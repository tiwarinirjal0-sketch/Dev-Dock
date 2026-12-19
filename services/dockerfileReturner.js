import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";

const has = async (d, f) => access(path.join(d, f)).then(() => true, () => false);
const IGNORE = new Set(["node_modules", ".git", "__MACOSX"]);

// Find project root: the shallowest dir (depth<=2) containing a marker
export async function findRoot(dir, markers, depth = 0) {
  for (const m of markers) if (await has(dir, m)) return dir;
  if (depth >= 2) return null;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || IGNORE.has(e.name)) continue;
    const r = await findRoot(path.join(dir, e.name), markers, depth + 1);
    if (r) return r;
  }
  return null;
}

export async function generate(root, port = 3000) {
  if (await has(root, "Dockerfile")) {
    const dockerfile = await readFile(path.join(root, "Dockerfile"), "utf8");
    const exposed = dockerfile.match(/^\s*EXPOSE\s+(\d+)/mi);
    return { kind: "custom", port: exposed ? Number(exposed[1]) : port, dockerfile: null };
  }

  if (await has(root, "package.json")) {
    const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    const s = pkg.scripts ?? {};
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const pm = (await has(root, "pnpm-lock.yaml")) ? "pnpm"
             : (await has(root, "yarn.lock")) ? "yarn" : "npm";
    const install = { npm: (await has(root, "package-lock.json")) ? "npm ci" : "npm install",
                      yarn: "yarn install --frozen-lockfile", pnpm: "corepack enable && pnpm i --frozen-lockfile" }[pm];
    const run = (c) => (pm === "npm" ? `npm run ${c}` : `${pm} ${c}`);

    // Static SPA (vite/CRA/etc.): has build, no server framework
    const server = ["express", "fastify", "koa", "@nestjs/core", "hono", "next"].some((d) => deps[d]);
    if (s.build && !server) {
      const out = deps.vite ? "dist" : deps["react-scripts"] ? "build" : "dist";
      return { kind: "static", port: 80, dockerfile: `
FROM node:20-alpine AS b
WORKDIR /app
COPY package*.json yarn.lock* pnpm-lock.yaml* ./
RUN ${install}
COPY . .
RUN ${run("build")}
FROM nginx:alpine
COPY --from=b /app/${out} /usr/share/nginx/html
RUN printf 'server{listen 80;location/{root /usr/share/nginx/html;try_files $uri /index.html;}}' > /etc/nginx/conf.d/default.conf
EXPOSE 80` };
    }
    const start = s.start ? run("start") : `node ${pkg.main ?? "index.js"}`;
    return { kind: "node", port, dockerfile: `
FROM node:20-alpine
WORKDIR /app
COPY package*.json yarn.lock* pnpm-lock.yaml* ./
RUN ${install}
COPY . .
${s.build ? `RUN ${run("build")}` : ""}
ENV NODE_ENV=production PORT=${port}
USER node
EXPOSE ${port}
CMD ["sh","-c","${start}"]` };
  }

  if (await has(root, "requirements.txt") || await has(root, "pyproject.toml")) {
    const req = await has(root, "requirements.txt");
    const cmd = (await has(root, "manage.py")) ? `python manage.py runserver 0.0.0.0:${port}`
              : (await has(root, "main.py")) && req && (await readFile(path.join(root, "requirements.txt"), "utf8")).match(/fastapi/i)
                ? `uvicorn main:app --host 0.0.0.0 --port ${port}`
              : `python ${(await has(root, "app.py")) ? "app.py" : "main.py"}`;
    return { kind: "python", port, dockerfile: `
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt* pyproject.toml* ./
RUN ${req ? "pip install --no-cache-dir -r requirements.txt" : "pip install --no-cache-dir ."}
COPY . .
ENV PORT=${port}
RUN useradd -m app && chown -R app /app
USER app
EXPOSE ${port}
CMD ["sh","-c","${cmd}"]` };
  }

  if (await has(root, "index.html"))
    return { kind: "static", port: 80, dockerfile: `FROM nginx:alpine\nCOPY . /usr/share/nginx/html\nEXPOSE 80` };

  if (await has(root, "go.mod"))
    return { kind: "go", port, dockerfile: `
FROM golang:1.22 AS b
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -o /app .
FROM gcr.io/distroless/static
COPY --from=b /app /app
ENV PORT=${port}
EXPOSE ${port}
CMD ["/app"]` };

  throw new Error("Unsupported project type");
}
