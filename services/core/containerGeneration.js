
import Docker from "dockerode";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const docker = new Docker();

const DEFAULT_MEMORY = 512 * 1024 * 1024; // 512 MB
const DEFAULT_CPUS = 1_000_000_000;       // 1 CPU


export async function containerGeneration(
    config,
    projectPath,
    hostPort,
    options = {}
) {
    const {
        runtime,
        dockerBaseImage,
        workingDirectory = ".",
        installcommand,
        buildCommand,
        startcommand,
        exposedPort = 3000,
        environment = {}
    } = config;

    // 1. Validate configuration

    if (!runtime || !dockerBaseImage) {
        throw new Error("Runtime or Docker base image is missing");
    }

    if (!startcommand?.command || !Array.isArray(startcommand.args)) {
        throw new Error("Invalid start command");
    }

    if (!Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) {
        throw new Error("Invalid host port");
    }

    if (!Number.isInteger(exposedPort) || exposedPort < 1 || exposedPort > 65535) {
        throw new Error("Invalid container port");
    }

    const validateCommand = (command) => {
        if (
            !command ||
            typeof command.command !== "string" ||
            !Array.isArray(command.args)
        ) {
            throw new Error("Invalid Docker command configuration");
        }
    };

    if (installcommand) validateCommand(installcommand);
    if (buildCommand) validateCommand(buildCommand);

    // 2. Generate unique deployment identity

    const deploymentId = randomUUID();

    const imageName = `devdock-${deploymentId}:latest`;
    const containerName = `devdock-${deploymentId}`;

    // Container port and host port are different.
    const containerPort = exposedPort;

    // 3. Generate Dockerfile

    const dockerWorkdir = path.posix.join(
        "/app",
        workingDirectory.replaceAll("\\", "/").replace(/^\/+/, "")
    );

  const dockerfileLines = [
    `FROM ${dockerBaseImage}`,
    "",
    `WORKDIR ${dockerWorkdir}`,
    "",
    "COPY . .",
    ""
];

    if (installcommand) {
        dockerfileLines.push(
            `RUN ${JSON.stringify([
                installcommand.command,
                ...installcommand.args
            ])}`,
            ""
        );
    }

    if (buildCommand) {
        dockerfileLines.push(
            `RUN ${JSON.stringify([
                buildCommand.command,
                ...buildCommand.args
            ])}`,
            ""
        );
    }

    dockerfileLines.push(
        `EXPOSE ${containerPort}`,
        "",
        `CMD ${JSON.stringify([
            startcommand.command,
            ...startcommand.args
        ])}`
    );

    const dockerFileContents = dockerfileLines.join("\n");

    // 4. Generate Docker ignore file

    const defaultIgnore = [
        "node_modules",
        ".git",
        ".env",
        ".env.*",
        "*.zip",
        "npm-debug.log",
        "coverage",
        "deployed-projects",
        "tests"
    ];

    // Preserve existing ignore rules
    let existingIgnore = "";

    try {
        existingIgnore = await readFile(
            path.join(projectPath, ".dockerignore"),
            "utf-8"
        );
    } catch {
        // No existing .dockerignore
    }

    const ignoreContents = [
        existingIgnore.trim(),
        ...defaultIgnore
    ].filter(Boolean);

    await writeFile(
        path.join(projectPath, "Dockerfile"),
        dockerFileContents
    );

    await writeFile(
        path.join(projectPath, ".dockerignore"),
        [...new Set(ignoreContents)].join("\n")
    );

    // 5. Build Docker image

    console.log(`Building image: ${imageName}`);

    const stream = await docker.buildImage(
        {
            context: projectPath,
            src: ["."]
        },
        {
            t: imageName
        }
    );

    await new Promise((resolve, reject) => {
        docker.modem.followProgress(
            stream,
            (err, output) => {
                if (err) return reject(err);

                const failure = output?.find(
                    event => event.error || event.errorDetail
                );

                if (failure) {
                    return reject(
                        new Error(
                            failure.error ||
                            failure.errorDetail.message
                        )
                    );
                }

                resolve(output);
            },
            event => {
                if (event.stream) {
                    process.stdout.write(event.stream);
                }

                if (event.error) {
                    console.error(event.error);
                }
            }
        );
    });

    console.log("Docker image built successfully");

    let container;

    try {

        // 6. Prepare container environment

        const containerEnvironment = {
            ...environment,
            PORT: String(containerPort)
        };

        const envArray = Object.entries(containerEnvironment).map(
            ([key, value]) => `${key}=${String(value)}`
        );

        // 7. Create container

        container = await docker.createContainer({

            Image: imageName,

            name: containerName,

            ExposedPorts: {
                [`${containerPort}/tcp`]: {}
            },

            Env: envArray,

            HostConfig: {

                PortBindings: {
                    [`${containerPort}/tcp`]: [
                        {
                            HostIp: "0.0.0.0",
                            HostPort: String(hostPort)
                        }
                    ]
                },

                // Resource restrictions
                Memory: options.memory ?? DEFAULT_MEMORY,
                NanoCpus: options.nanoCpus ?? DEFAULT_CPUS,
                PidsLimit: options.pidsLimit ?? 100,

                // Basic container hardening
                CapDrop: ["ALL"],
                SecurityOpt: ["no-new-privileges:true"],

                // Restart policy
                RestartPolicy: {
                    Name: "unless-stopped"
                }
            }
        });

        // 8. Start container

        await container.start();

        console.log(`Container started: ${container.id}`);

        // 9. Start collecting logs without blocking deployment

        const logStream = await container.logs({
            follow: true,
            stdout: true,
            stderr: true,
            timestamps: true
        });

        logStream.on("data", chunk => {
            process.stdout.write(chunk.toString());
        });

        logStream.on("error", err => {
            console.error("Container log error:", err.message);
        });

        // 10. Wait for application readiness

        await tcpHealthCheck(hostPort, 30000);

        // 11. Generate accessible URL

        const url = options.publicUrl ||
            `http://localhost:${hostPort}`;

        // 12. Return deployment information

        return {
            status: "running",
            deploymentId,
            containerId: container.id,
            containerName,
            imageName,
            hostPort,
            containerPort,
            url
        };

    } catch (error) {

        console.error("Deployment failed:", error);

        // Stop and remove failed container
        if (container) {
            try {
                await container.stop({ t: 5 });
            } catch {}

            try {
                await container.remove({ force: true });
            } catch {}
        }

        throw error;
    }
}



export async function tcpHealthCheck(
    port,
    timeoutMs = 30000
) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {

        const connected = await new Promise(resolve => {
            const socket = net.createConnection({
                host: "127.0.0.1",
                port
            });

            socket.setTimeout(1000);

            socket.once("connect", () => {
                socket.destroy();
                resolve(true);
            });

            socket.once("error", () => {
                socket.destroy();
                resolve(false);
            });

            socket.once("timeout", () => {
                socket.destroy();
                resolve(false);
            });
        });

        if (connected) {
            console.log(`Application ready on port ${port}`);

            return true;
        }

        await new Promise(resolve => setTimeout(resolve, 500));
    }

    throw new Error(
        `Application failed to become ready on port ${port}`
    );
}
