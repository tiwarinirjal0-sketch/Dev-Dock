
import { searchFile } from "../../src/utils/helper.js";

export async function ProjectTypeDetector(projectPath) {

    const baseForDetection = [
        // JavaScript / TypeScript
        { file: "package.json", type: "node" },
        { file: "deno.json", type: "deno" },
        { file: "deno.jsonc", type: "deno" },

        // Python
        { file: "pyproject.toml", type: "python" },
        { file: "requirements.txt", type: "python" },
        { file: "Pipfile", type: "python" },
        { file: "setup.py", type: "python" },
        { file: "setup.cfg", type: "python" },

        // PHP
        { file: "composer.json", type: "php" },

        // Go
        { file: "go.mod", type: "go" },

        // Rust
        { file: "Cargo.toml", type: "rust" },

        // Java
        { file: "pom.xml", type: "java" },
        { file: "build.gradle", type: "java" },
        { file: "build.gradle.kts", type: "java" },

        // Ruby
        { file: "Gemfile", type: "ruby" },

        // C# / .NET
        { file: ".csproj", type: "dotnet" },
        { file: ".sln", type: "dotnet" },

        // Elixir
        { file: "mix.exs", type: "elixir" },

        // Dart / Flutter
        { file: "pubspec.yaml", type: "dart" },

        // Swift
        { file: "Package.swift", type: "swift" },

        // Scala
        { file: "build.sbt", type: "scala" },

        // C / C++
        { file: "CMakeLists.txt", type: "cpp" },

        // Native build
        { file: "Makefile", type: "native" },

        // Docker
        { file: "Dockerfile", type: "docker" },
        { file: "docker-compose.yml", type: "docker-compose" },
        { file: "compose.yaml", type: "docker-compose" },
    ];

    // Search for all supported marker files
    const results = await Promise.all(
        baseForDetection.map(async ({ file, type }) => {
            const found = await searchFile(projectPath, file);

            return found ? { file, type, path: found } : null;
        })
    );

    const markers = results.filter(Boolean);

    // No supported project files found
    if (markers.length === 0) {
        return {
            status: 'unsupported',
            runtime: null,
            candidates: []
        };
    }

    // Get unique detected runtimes
    const candidates = [
        ...new Set(markers.map(marker => marker.type))
    ];

    // Multiple different runtimes found
    if (candidates.length > 1) {
        return {
            status: 'ambiguous',
            runtime: null,
            candidates,
            markers
        };
    }

    // One runtime identified
    return {
        status: 'detected',
        runtime: candidates[0],
        candidates,
        markers
    };
}
