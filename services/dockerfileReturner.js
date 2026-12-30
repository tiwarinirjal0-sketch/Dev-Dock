import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const IGNORE = new Set([
  'node_modules', '.git', '__MACOSX', 'dist', 'build', 'vendor', 'target',
  '.next', '.nuxt', 'coverage', '.venv', 'venv', '.turbo', 'out',
]);

const IGNORE_SOURCE = new Set([
  ...IGNORE, 'tests', 'test', '__tests__', '.cache', '.idea', '.vscode', 'docs', 'examples',
]);

export const MARKERS = [
  'Dockerfile', 'package.json', 'requirements.txt', 'pyproject.toml', 'Pipfile', 'setup.py',
  'go.mod', 'Cargo.toml', 'Gemfile', 'composer.json', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'mix.exs', 'rebar.config',
  'pubspec.yaml', 'deno.json', 'deno.jsonc', 'bun.lockb', 'bun.lock', 'Package.swift',
  'build.sbt', 'stack.yaml', 'cabal.project', 'shard.yml', 'build.zig', 'zig.zon',
  'main.go', 'main.py', 'app.py', 'manage.py', 'index.html', 'Procfile', 'Makefile',
  '*.csproj', '*.fsproj', '*.sln', '*.gemspec', '*.cabal',
];

const MARKER_WEIGHTS = new Map([
  ['dockerfile', 100],
  ['package.json', 60],
  ['go.mod', 55],
  ['cargo.toml', 55],
  ['pyproject.toml', 55],
  ['requirements.txt', 50],
  ['gemfile', 55],
  ['composer.json', 55],
  ['pom.xml', 55],
  ['build.gradle', 55],
  ['build.gradle.kts', 55],
  ['*.csproj', 55],
  ['*.fsproj', 55],
  ['*.sln', 45],
  ['mix.exs', 55],
  ['pubspec.yaml', 55],
  ['deno.json', 50],
  ['deno.jsonc', 50],
  ['bun.lockb', 40],
  ['bun.lock', 40],
  ['pipfile', 45],
  ['setup.py', 45],
  ['procfile', 20],
  ['main.py', 30],
  ['app.py', 25],
  ['manage.py', 30],
  ['main.go', 30],
  ['makefile', 10],
  ['index.html', 3],
]);

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const STATIC_DEFAULT_PORT = 8080;

async function readDir(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const files = new Set();
    const dirs = new Set();
    for (const entry of entries) {
      if (entry.isFile()) files.add(entry.name);
      else if (entry.isDirectory()) dirs.add(entry.name);
    }
    return { entries, files, dirs };
  } catch {
    return { entries: [], files: new Set(), dirs: new Set() };
  }
}

async function readOptional(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

function matchesMarker(files, marker) {
  if (marker.startsWith('*.')) {
    const suffix = marker.slice(1).toLowerCase();
    for (const file of files) if (file.toLowerCase().endsWith(suffix)) return true;
    return false;
  }
  return files.has(marker);
}

function markerWeight(marker) {
  return MARKER_WEIGHTS.get(marker.toLowerCase()) ?? 30;
}

// Find project root: best-scoring directory up to maxDepth, preferring root on ties.
export async function findRoot(dir, markers = MARKERS, options = {}) {
  const maxDepth = options.maxDepth ?? 4;
  const root = path.resolve(dir);
  let best = null;

  async function walk(current, depth) {
    const { files, dirs } = await readDir(current);
    let score = 0;
    const seen = new Set();
    for (const marker of markers) {
      const key = marker.toLowerCase();
      if (seen.has(key)) continue;
      if (matchesMarker(files, marker)) {
        seen.add(key);
        score += markerWeight(marker);
      }
    }
    if (score > 0) {
      const candidate = { dir: current, depth, score };
      if (
        !best
        || candidate.score > best.score
        || (candidate.score === best.score && candidate.depth < best.depth)
        || (candidate.score === best.score && candidate.depth === best.depth && candidate.dir < best.dir)
      ) {
        best = candidate;
      }
    }
    if (depth >= maxDepth) return;
    for (const name of [...dirs].sort()) {
      if (IGNORE.has(name) || name.startsWith('.')) continue;
      await walk(path.join(current, name), depth + 1);
    }
  }

  await walk(root, 0);
  return best ? best.dir : null;
}

export function parseDockerfilePort(content) {
  let exposes = [];
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^FROM\s+/i.test(line)) {
      exposes = [];
      continue;
    }
    const match = line.match(/^EXPOSE\s+(.+)$/i);
    if (match) {
      for (const token of match[1].trim().split(/\s+/)) {
        const port = Number(token.split('/')[0]);
        if (Number.isInteger(port) && port > 0) exposes.push(port);
      }
    }
  }
  return exposes.length ? exposes[0] : null;
}

function sanitizeBuildEnv(buildEnv = []) {
  const seen = new Set();
  const result = [];
  for (const entry of buildEnv || []) {
    if (!entry || typeof entry.key !== 'string' || !ENV_KEY_PATTERN.test(entry.key)) continue;
    if (entry.key === 'PORT' || seen.has(entry.key)) continue;
    seen.add(entry.key);
    result.push({ key: entry.key, value: String(entry.value ?? '') });
  }
  return result;
}

function buildArgBlock(buildEnv) {
  return sanitizeBuildEnv(buildEnv)
    .map(({ key }) => `ARG ${key}\nENV ${key}=$${key}`)
    .join('\n');
}

function joinSteps(steps) {
  return steps.filter((step) => step && step.trim()).join('\n');
}

function detectNodeMajor(rootFiles, pkg, nvmrc, nodeVersionFile) {
  const candidates = [nvmrc, nodeVersionFile, pkg?.engines?.node];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const value = candidate.trim();
    if (!value) continue;
    const alias = /^lts\/([a-z]+)/i.exec(value);
    if (alias) {
      const names = { argon: 4, boron: 6, carbon: 8, dubnium: 10, erbium: 12, fermium: 14, gallium: 16, hydrogen: 18, iron: 20, jod: 22, jade: 22, krypton: 24 };
      const mapped = names[alias[1].toLowerCase()];
      if (mapped) return mapped;
    }
    const match = value.match(/(\d{2,})/);
    if (match) {
      const major = Number(match[1]);
      if (major >= 14 && major <= 30) return major;
    }
  }
  return 22;
}

function detectPackageManager(names, pkg) {
  const field = typeof pkg?.packageManager === 'string' ? pkg.packageManager : '';
  if (/^pnpm@/i.test(field)) return 'pnpm';
  if (/^yarn@/i.test(field)) return 'yarn';
  if (/^bun@/i.test(field)) return 'bun';
  if (names.has('pnpm-lock.yaml')) return 'pnpm';
  if (names.has('yarn.lock')) return 'yarn';
  if (names.has('bun.lockb') || names.has('bun.lock')) return 'bun';
  return 'npm';
}

function hasLockfile(names, pm) {
  if (pm === 'npm') return names.has('package-lock.json') || names.has('npm-shrinkwrap.json');
  if (pm === 'pnpm') return names.has('pnpm-lock.yaml');
  if (pm === 'yarn') return names.has('yarn.lock');
  if (pm === 'bun') return names.has('bun.lockb') || names.has('bun.lock');
  return false;
}

function packageManagerSetup(pm) {
  if (pm === 'pnpm' || pm === 'yarn') return 'RUN npm install -g corepack && corepack enable';
  if (pm === 'bun') return 'RUN npm install -g bun';
  return '';
}

function defaultInstallCommand(names, pkg, pm) {
  const frozen = hasLockfile(names, pm);
  if (pm === 'pnpm') return `pnpm install ${frozen ? '--frozen-lockfile' : ''}`.trim();
  if (pm === 'yarn') {
    const field = typeof pkg?.packageManager === 'string' ? pkg.packageManager : '';
    const match = field.match(/^yarn@(\d+)/i);
    const major = match ? Number(match[1]) : 1;
    const immutable = major >= 2 || names.has('.yarnrc.yml');
    return `yarn install ${immutable ? '--immutable' : '--frozen-lockfile'}`;
  }
  if (pm === 'bun') return `bun install ${frozen ? '--frozen-lockfile' : ''}`.trim();
  return frozen ? 'npm ci' : 'npm install';
}

function runScriptCommand(pm, script) {
  return `${pm} run ${script}`;
}

function resolveEntryFile(names, main) {
  if (typeof main === 'string' && /^[A-Za-z0-9._/-]+$/.test(main) && !main.includes('..')) return main;
  for (const candidate of ['index.js', 'server.js', 'app.js', 'main.js']) {
    if (names.has(candidate)) return candidate;
  }
  return 'index.js';
}

function nginxConfig(port) {
  return `server {
    listen ${port};
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location ~* \\.(?:js|css|svg|png|jpg|jpeg|gif|ico|woff2?)$ {
        expires 7d;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }
}
`;
}

function quoteShell(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function sanitizeOutputCandidates(candidates) {
  const result = [];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/^\.\//, '').replace(/\/+$/, '');
    if (!cleaned) continue;
    if (cleaned.startsWith('/') || cleaned.includes('..') || !/^[A-Za-z0-9._/-]+$/.test(cleaned)) continue;
    if (!result.includes(cleaned)) result.push(cleaned);
    if (result.length >= 10) break;
  }
  return result;
}

async function detectStaticOutputs(root, names, deps) {
  const candidates = [];
  for (const name of names) {
    if (!/^vite\.config\.(?:js|ts|mjs|cjs)$/.test(name)) continue;
    const text = await readOptional(path.join(root, name));
    if (!text) continue;
    const match = text.match(/outDir\s*:\s*['"`]([^'"`]+)['"`]/);
    if (match) candidates.push(match[1]);
  }
  if (names.has('angular.json')) {
    const text = await readOptional(path.join(root, 'angular.json'));
    if (text) {
      try {
        const config = JSON.parse(text);
        for (const project of Object.values(config.projects || {})) {
          const outputPath = project?.architect?.build?.options?.outputPath;
          if (typeof outputPath === 'string') candidates.push(outputPath);
          else if (outputPath && typeof outputPath === 'object' && typeof outputPath.base === 'string') {
            candidates.push(outputPath.base, `${outputPath.base}/browser`);
          }
        }
      } catch { /* ignore malformed angular.json */ }
    }
  }
  if (deps['react-scripts']) candidates.push('build');
  if (deps.astro) candidates.push('dist');
  if (deps['@sveltejs/kit']) candidates.push('build');
  if (deps.nuxt) candidates.push('.output/public', 'dist');
  candidates.push('dist', 'build', 'out', '.output/public', 'public');
  return sanitizeOutputCandidates(candidates);
}

function staticNginxFile(port) {
  return { 'devdock-nginx.conf': nginxConfig(port) };
}

function plainStaticPlan(options = {}) {
  const port = options.port ?? STATIC_DEFAULT_PORT;
  const dockerfile = joinSteps([
    'FROM nginxinc/nginx-unprivileged:alpine',
    'COPY . /usr/share/nginx/html',
    'COPY devdock-nginx.conf /etc/nginx/conf.d/default.conf',
    `EXPOSE ${port}`,
  ]);
  return { kind: 'static', port, dockerfile, files: staticNginxFile(port) };
}

async function builtStaticPlan({ root, names, deps, pkg, pm, installCommand, buildCommand, options, buildEnv }) {
  const port = options.port ?? STATIC_DEFAULT_PORT;
  const { files: rootFiles } = await readDir(root);
  const nvmrc = await readOptional(path.join(root, '.nvmrc'));
  const nodeVersion = await readOptional(path.join(root, '.node-version'));
  const nodeMajor = detectNodeMajor(rootFiles, pkg, nvmrc, nodeVersion);
  const nodeBase = `node:${nodeMajor}-${nodeMajor >= 18 ? 'bookworm' : 'bullseye'}-slim`;
  const defaultInstall = defaultInstallCommand(names, pkg, pm);
  const effectiveInstall = installCommand || defaultInstall;
  const defaultBuild = pkg?.scripts?.build ? runScriptCommand(pm, 'build') : '';
  const effectiveBuild = buildCommand || defaultBuild;
  const outputs = await detectStaticOutputs(root, names, deps);
  const outputList = outputs.map(quoteShell).join(' ');

  const steps = [
    `FROM ${nodeBase} AS builder`,
    'WORKDIR /app',
    'RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*',
    packageManagerSetup(pm),
    buildArgBlock(buildEnv),
  ];

  if (installCommand) {
    steps.push('COPY . .');
    steps.push(`RUN ${effectiveInstall}`);
  } else {
    steps.push('COPY package.json package-lock.json* npm-shrinkwrap.json* yarn.lock* pnpm-lock.yaml* bun.lock* bun.lockb* ./');
    steps.push(`RUN ${effectiveInstall}`);
    steps.push('COPY . .');
  }
  if (effectiveBuild) steps.push(`RUN ${effectiveBuild}`);
  steps.push(
    `RUN set -e; rm -rf /out; mkdir -p /out; for d in ${outputList}; do if [ -f "$d/index.html" ]; then cp -R "$d"/. /out/; exit 0; fi; done; echo "Static build output with index.html was not found" >&2; exit 1`,
    'FROM nginxinc/nginx-unprivileged:alpine',
    'COPY --from=builder /out /usr/share/nginx/html',
    'COPY devdock-nginx.conf /etc/nginx/conf.d/default.conf',
    `EXPOSE ${port}`,
  );

  return {
    kind: 'static',
    port,
    dockerfile: joinSteps(steps),
    files: staticNginxFile(port),
  };
}

async function planNode(root, names, pkg, options = {}) {
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}), ...(pkg.optionalDependencies || {}) };
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const pm = detectPackageManager(names, pkg);
  const buildEnv = options.buildEnv || [];

  const serverDeps = [
    'express', 'fastify', 'koa', '@nestjs/core', 'hono', 'next', '@remix-run/node',
    '@remix-run/express', '@sveltejs/kit', 'nuxt', '@adonisjs/core', 'restify',
  ];
  const server = serverDeps.some((dep) => deps[dep]);
  const frontendDeps = [
    'vite', 'react-scripts', '@angular/core', 'svelte', 'astro', 'next', 'nuxt',
    '@vue/cli-service', 'parcel', 'webpack',
  ];
  const hasBuild = Boolean(scripts.build);
  const hasIndex = names.has('index.html');

  if (!server && hasIndex && !scripts.start && !hasBuild) {
    return plainStaticPlan(options);
  }

  const isStatic = !server && (
    (hasBuild && (frontendDeps.some((dep) => deps[dep]) || !scripts.start))
    || (hasIndex && !scripts.start && hasBuild)
  );

  if (isStatic) {
    return builtStaticPlan({
      root,
      names,
      deps,
      pkg,
      pm,
      installCommand: options.installCommand,
      buildCommand: options.buildCommand,
      options,
      buildEnv,
    });
  }

  const port = options.port ?? 3000;
  const { files: rootFiles } = await readDir(root);
  const nvmrc = await readOptional(path.join(root, '.nvmrc'));
  const nodeVersion = await readOptional(path.join(root, '.node-version'));
  const nodeMajor = detectNodeMajor(rootFiles, pkg, nvmrc, nodeVersion);
  const nodeBase = `node:${nodeMajor}-${nodeMajor >= 18 ? 'bookworm' : 'bullseye'}-slim`;
  const installCommand = options.installCommand || defaultInstallCommand(names, pkg, pm);
  const buildCommand = options.buildCommand || (hasBuild ? runScriptCommand(pm, 'build') : '');
  const startCommand = options.startCommand
    || (scripts.start ? runScriptCommand(pm, 'start') : `node ${resolveEntryFile(names, pkg.main)}`);

  const steps = [
    `FROM ${nodeBase}`,
    'WORKDIR /app',
    'RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*',
    packageManagerSetup(pm),
    buildArgBlock(buildEnv),
  ];

  if (options.installCommand) {
    steps.push('COPY . .');
    steps.push(`RUN ${installCommand}`);
  } else {
    steps.push('COPY package.json package-lock.json* npm-shrinkwrap.json* yarn.lock* pnpm-lock.yaml* bun.lock* bun.lockb* ./');
    steps.push(`RUN ${installCommand}`);
    steps.push('COPY . .');
  }
  if (buildCommand) steps.push(`RUN ${buildCommand}`);
  steps.push(
    'RUN chown -R node:node /app',
    `ENV NODE_ENV=production PORT=${port}`,
    'USER node',
    `EXPOSE ${port}`,
    `CMD ["sh","-c",${JSON.stringify(startCommand)}]`,
  );

  return { kind: 'node', port, dockerfile: joinSteps(steps), files: {} };
}

async function collectSourceFiles(root, { maxDepth = 3 } = {}) {
  const results = [];
  async function walk(current, depth) {
    if (depth > maxDepth) return;
    const { entries } = await readDir(current);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORE_SOURCE.has(entry.name) || entry.name.startsWith('.')) continue;
        await walk(path.join(current, entry.name), depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.py')) {
        results.push(path.join(current, entry.name));
      }
    }
  }
  await walk(root, 0);
  return results.sort((a, b) => {
    const relA = path.relative(root, a);
    const relB = path.relative(root, b);
    const depthDiff = relA.split(path.sep).length - relB.split(path.sep).length;
    if (depthDiff !== 0) return depthDiff;
    const nameScore = (p) => (/^(?:main|app|server|api|asgi|wsgi)\.py$/.test(path.basename(p)) ? 0 : 1);
    return nameScore(a) - nameScore(b) || relA.localeCompare(relB);
  });
}

async function findPythonClassApp(root, className) {
  const pattern = new RegExp(`^\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*${className}\\s*\\(`, 'm');
  const files = await collectSourceFiles(root, { maxDepth: 3 });
  for (const file of files) {
    const content = await readOptional(file);
    if (!content) continue;
    const match = content.match(pattern);
    if (!match) continue;
    const rel = path.relative(root, file).split(path.sep);
    const base = rel[rel.length - 1].replace(/\.py$/, '');
    const parts = base === '__init__' ? rel.slice(0, -1) : [...rel.slice(0, -1), base];
    const moduleName = parts.join('.');
    if (moduleName) return `${moduleName}:${match[1]}`;
  }
  return null;
}

function detectPythonVersion(pythonVersionFile, runtimeTxt, pyprojectText) {
  const candidates = [];
  if (pythonVersionFile) candidates.push(pythonVersionFile.trim());
  if (runtimeTxt) candidates.push(runtimeTxt.trim().replace(/^python-/i, ''));
  if (pyprojectText) {
    const match = pyprojectText.match(/requires-python\s*=\s*["'][^"']*?(\d+)\.(\d+)/);
    if (match) candidates.push(`${match[1]}.${match[2]}`);
  }
  for (const candidate of candidates) {
    const match = /^(\d+)\.(\d+)/.exec(candidate || '');
    if (!match) continue;
    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (major === 3 && minor >= 8 && minor <= 15) return `${major}.${minor}`;
  }
  return '3.12';
}

async function planPython(root, names, options = {}) {
  const requirementsText = names.has('requirements.txt') ? (await readOptional(path.join(root, 'requirements.txt'))) || '' : '';
  const pyprojectText = names.has('pyproject.toml') ? (await readOptional(path.join(root, 'pyproject.toml'))) || '' : '';
  const hasRequirements = names.has('requirements.txt');
  const hasPyproject = names.has('pyproject.toml');
  if (names.has('Pipfile') && !hasRequirements && !hasPyproject) return null;
  if (!hasRequirements && !hasPyproject && !names.has('main.py') && !names.has('app.py') && !names.has('manage.py')) return null;

  const depsText = `${requirementsText}\n${pyprojectText}`.toLowerCase();
  const hasDjango = names.has('manage.py');
  const hasFastapi = /fastapi/.test(depsText);
  const hasFlask = /(?:^|[^a-z])flask(?:[^a-z]|$)/.test(depsText);
  const port = options.port ?? 3000;

  let startCommand = options.startCommand || '';
  if (!startCommand) {
    if (hasDjango) startCommand = `python manage.py runserver 0.0.0.0:${port} --noreload`;
    else if (hasFastapi) {
      const target = await findPythonClassApp(root, 'FastAPI');
      if (target) startCommand = `python -m uvicorn ${target} --host 0.0.0.0 --port ${port}`;
    }
    if (!startCommand && hasFlask) {
      const target = await findPythonClassApp(root, 'Flask');
      if (target) startCommand = `python -m flask --app ${target} run --host 0.0.0.0 --port ${port}`;
    }
    if (!startCommand && names.has('main.py')) startCommand = 'python main.py';
    if (!startCommand && names.has('app.py')) startCommand = 'python app.py';
  }
  if (!startCommand) return null;

  const pythonVersion = detectPythonVersion(
    names.has('.python-version') ? await readOptional(path.join(root, '.python-version')) : null,
    names.has('runtime.txt') ? await readOptional(path.join(root, 'runtime.txt')) : null,
    pyprojectText,
  );
  const buildEnv = options.buildEnv || [];
  const needsUvicorn = startCommand.startsWith('python -m uvicorn') && !/uvicorn/.test(depsText);
  const editableRequirements = /(?:^|\n)\s*(?:-e|--editable)\s+\./.test(requirementsText);
  const installablePyproject = /^\s*\[(?:project|build-system|tool\.poetry)\]/m.test(pyprojectText);

  const steps = [
    `FROM python:${pythonVersion}-slim-bookworm`,
    'ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1',
    'WORKDIR /app',
    'RUN apt-get update && apt-get install -y --no-install-recommends build-essential libpq-dev libffi-dev libssl-dev git && rm -rf /var/lib/apt/lists/*',
    buildArgBlock(buildEnv),
  ];

  if (options.installCommand) {
    steps.push('COPY . .');
    steps.push(`RUN ${options.installCommand}`);
  } else if (hasRequirements && !editableRequirements) {
    steps.push('COPY requirements.txt ./');
    steps.push('RUN pip install --no-cache-dir -r requirements.txt');
    steps.push('COPY . .');
  } else if (hasRequirements) {
    steps.push('COPY . .');
    steps.push('RUN pip install --no-cache-dir -r requirements.txt');
  } else if (hasPyproject) {
    steps.push('COPY . .');
    if (installablePyproject) steps.push('RUN pip install --no-cache-dir .');
  } else {
    steps.push('COPY . .');
  }
  if (needsUvicorn) steps.push('RUN python -m pip install --no-cache-dir uvicorn');
  steps.push(
    'RUN useradd --create-home --uid 10001 app && chown -R app:app /app',
    `ENV PORT=${port}`,
    'USER app',
    `EXPOSE ${port}`,
    `CMD ["sh","-c",${JSON.stringify(startCommand)}]`,
  );

  return { kind: 'python', port, dockerfile: joinSteps(steps), files: {} };
}

async function findGoMainTarget(root, names, dirs) {
  const rootGo = [...names].filter((name) => name.endsWith('.go') && !name.endsWith('_test.go'));
  for (const name of rootGo) {
    const text = await readOptional(path.join(root, name));
    if (text && /^package\s+main\s*$/m.test(text)) return './';
  }
  if (dirs.has('cmd')) {
    const { dirs } = await readDir(path.join(root, 'cmd'));
    const candidates = [];
    for (const dir of [...dirs].sort()) {
      if (dir.startsWith('.')) continue;
      const sub = await readDir(path.join(root, 'cmd', dir));
      for (const file of sub.files) {
        if (!file.endsWith('.go') || file.endsWith('_test.go')) continue;
        const text = await readOptional(path.join(root, 'cmd', dir, file));
        if (text && /^package\s+main\s*$/m.test(text)) {
          candidates.push(`./cmd/${dir}`);
          break;
        }
      }
    }
    if (candidates.length) {
      const priority = ['server', 'app', 'api', 'web', 'main'];
      candidates.sort((a, b) => {
        const nameA = a.split('/').pop();
        const nameB = b.split('/').pop();
        const indexA = priority.indexOf(nameA);
        const indexB = priority.indexOf(nameB);
        return (indexA === -1 ? 99 : indexA) - (indexB === -1 ? 99 : indexB) || a.localeCompare(b);
      });
      return candidates[0];
    }
  }
  return null;
}

function detectGoVersion(goModText) {
  const toolchain = goModText.match(/^toolchain\s+go(\d+)\.(\d+)/m);
  const directive = goModText.match(/^go\s+(\d+)\.(\d+)/m);
  const match = toolchain || directive;
  if (!match) return '1.23';
  const version = `${match[1]}.${match[2]}`;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major === 1 && minor >= 20 && minor <= 30) return version;
  return '1.23';
}

async function planGo(root, names, dirs, options = {}) {
  const goModText = (await readOptional(path.join(root, 'go.mod'))) || '';
  const target = await findGoMainTarget(root, names, dirs);
  if (!target) return null;
  const goVersion = detectGoVersion(goModText);
  const port = options.port ?? 3000;
  const hasVendor = dirs.has('vendor');
  const buildEnv = options.buildEnv || [];
  const defaultBuild = `CGO_ENABLED=1 go build -o /app/app ${hasVendor ? '-mod=vendor ' : ''}${target}`;
  const buildCommand = options.buildCommand || defaultBuild;
  const startCommand = options.startCommand || '';

  const builderSteps = [
    `FROM golang:${goVersion}-bookworm AS builder`,
    'WORKDIR /app',
    buildArgBlock(buildEnv),
  ];
  if (options.installCommand) {
    builderSteps.push('COPY . .');
    builderSteps.push(`RUN ${options.installCommand}`);
  } else if (hasVendor) {
    builderSteps.push('COPY . .');
  } else {
    builderSteps.push('COPY go.mod go.sum* ./');
    builderSteps.push('RUN go mod download');
    builderSteps.push('COPY . .');
  }
  builderSteps.push(`RUN ${buildCommand}`);

  const finalSteps = [
    'FROM debian:bookworm-slim',
    'RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 10001 app',
    'WORKDIR /app',
    'COPY --from=builder /app/app /app/app',
    'RUN chown -R app:app /app',
    `ENV PORT=${port}`,
    'USER app',
    `EXPOSE ${port}`,
    startCommand ? `CMD ["sh","-c",${JSON.stringify(startCommand)}]` : 'CMD ["/app/app"]',
  ];

  return { kind: 'go', port, dockerfile: joinSteps([...builderSteps, ...finalSteps]), files: {} };
}

export async function generate(root, options = {}) {
  const normalizedOptions = typeof options === 'number' ? { port: options } : (options || {});
  const info = await readDir(root);
  const { files: names, dirs } = info;

  if (names.has('Dockerfile')) {
    const dockerfile = await readOptional(path.join(root, 'Dockerfile')) || '';
    const exposed = parseDockerfilePort(dockerfile);
    return {
      kind: 'custom',
      port: normalizedOptions.port ?? exposed ?? 3000,
      dockerfile: null,
      files: {},
    };
  }

  if (names.has('package.json')) {
    const raw = await readOptional(path.join(root, 'package.json'));
    let pkg;
    try {
      pkg = JSON.parse(raw || '{}');
    } catch (error) {
      throw new Error(`Invalid package.json: ${error.message}`);
    }
    return planNode(root, names, pkg, normalizedOptions);
  }

  if (names.has('requirements.txt') || names.has('pyproject.toml') || names.has('Pipfile')) {
    const plan = await planPython(root, names, normalizedOptions);
    if (plan) return plan;
  }

  if (names.has('go.mod')) {
    const plan = await planGo(root, names, dirs, normalizedOptions);
    if (plan) return plan;
  }

  if (names.has('main.py') || names.has('app.py') || names.has('manage.py')) {
    const plan = await planPython(root, names, normalizedOptions);
    if (plan) return plan;
  }

  if (names.has('index.html')) {
    return plainStaticPlan(normalizedOptions);
  }

  return null;
}
