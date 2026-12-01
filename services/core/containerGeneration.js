
import {writeFileSync} from "node:fs"
import Docker from "dockerode"
import { error } from "node:console"
import net from 'node:net'
import { spawn } from "node:child_process"



export async function containerGeneration({startcommand, installcommand},projectPath,port) {
    //fileCreation
     let imageName = "devdock-project:latest" ;
    const docker = new Docker()

    const dockerFileContents = 
                                `
                                FROM node:22

                                WORKDIR /app
                             

                                COPY package*.json ./
                                 
                                RUN npm ci

                                COPY . .

                                EXPOSE 3000

                                CMD ${JSON.stringify([
                                                    startcommand.command,
                                                    startcommand.args
                                                     ])}
                                                                
                                `
    
    const dockerIgnoreFileContents = 
                                        `
                                        node_modules
                                        .git
                                        .env
                                        
                                        npm-debug.logt

                                        `




    writeFileSync(`${projectPath}/Dockerfile`, dockerFileContents)
    writeFileSync(`${projectPath}/.dockerignore`, dockerIgnoreFileContents)
    
   //docker image build

    const stream = await docker.buildImage(
        {
            context: projectPath,
            src: ["."]
        },
        {
            t: ["devdock-project:latest"]
        }
    );

    await new Promise((resolve, reject) => {
        docker.modem.followProgress(
            stream,
            (err, output) => {
                if (err) return reject(err);
                resolve(output);
            },
            (event) => {
                if (event.stream) {
                    process.stdout.write(event.stream);
                }

                if (event.error) {
                    console.error(event.error);
                }
            }
        );
    });

      // Create a container from the image we just built
        const container = await docker.createContainer({

            // Tell Docker which image to use
            Image: imageName,

            // The application listens on port 3000 INSIDE the container
            ExposedPorts: {
                "5000/tcp": {}
            },

            // Configure how container ports connect to host ports
            HostConfig: {
                PortBindings: {
                    "5000/tcp": [
                        {
                            // The port assigned by DevDock on the host machine
                            HostPort: String(port)
                        }
                    ]
                }
            },

            // Command that Docker executes when starting the container
            Cmd: [
                startcommand.command,
                startcommand.args
            ]
        });

        // Start the containser
        await container.start();
        
        const responseCondition = await tcpHealthCheck(port)
       
          await containerLogs.call({docker},container.id)
        return responseCondition

       

    
}
/*
return the container logs after starting
get the container id or name
spawn a function with command to check contaier logs
get back the logs
*/

async function containerLogs(containerId) {

    const container = this.docker.getContainer(containerId);
    console.log(container)
    const stream = await container.logs({
        follow: true,
        stdout: true,
        stderr: true,
        timestamps: true
    });
    console.log(stream)

    stream.on("data", (chunk) => {
        console.log(chunk.toString());
    });

    stream.on("error", (err) => {
        console.error("Log error:", err);
    });
}

export async function tcpHealthCheck(port){
    return new Promise((resolve, reject) => {
        const startTime = Date.now()
        const timeout = 1000

        function checkConnection(){
            if(Date.now()-startTime >= timeout){
                reject(new Error("server didnot responded withinn time"))
                return
            }
            const socket = net.createConnection({
                host: '127.0.0.1',
                port: port
            })

            socket.on("connect", ()=> {
                console.log("connection happend in around: ",(Date.now()-startTime)/1000)
                socket.destroy()
                resolve(`http://localhost:${port}`)
            })

            socket.on('error',(err)=>{
                socket.destroy()
                setTimeout(()=>{
                    checkConnection()
                },500)
            })
        }
        checkConnection()
    })
}


// export async function urlGenerator(port) {
//     return new Promise((resolve, reject) => {

//         const startTime = Date.now()
//         const timeout = 10000

//         function checkConnection() {

//             if (Date.now() - startTime >= timeout) {
//                 reject(new Error('Server did not start within 10 seconds'))
//                 return
//             }

//             const socket = net.createConnection({
//                 host: '127.0.0.1',
//                 port: port
//             })

//             socket.on('connect', () => {
//                 console.log("connection happend in around: ",(Date.now()-startTime)/1000)
//                 socket.destroy()
//                 resolve(`http://localhost:${port}`);  //Hardcoded for now
//             })

//             socket.on('error', () => {
//                 socket.destroy()

//                 setTimeout(() => {
//                     checkConnection()
//                 }, 500)
//             })
//         }

//         checkConnection()
//     })
// }
