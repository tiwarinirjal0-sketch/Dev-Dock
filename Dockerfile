FROM node:24-bookworm-slim

ARG TARGETARCH
ARG DOCKER_CLI_VERSION=29.10.2
ARG BUILDX_VERSION=0.39.1
ARG NIXPACKS_VERSION=1.41.0

WORKDIR /app

# Install the Docker CLI, Buildx plugin and Nixpacks CLI used by the worker.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl tar gzip \
 && rm -rf /var/lib/apt/lists/* \
 && ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
 && case "$ARCH" in \
      amd64) DOCKER_ARCH=x86_64; NIXPACKS_ARCH=x86_64-unknown-linux-musl; BUILDX_ARCH=amd64 ;; \
      arm64) DOCKER_ARCH=aarch64; NIXPACKS_ARCH=aarch64-unknown-linux-musl; BUILDX_ARCH=arm64 ;; \
      *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;; \
    esac \
 && curl -fsSL "https://download.docker.com/linux/static/stable/${DOCKER_ARCH}/docker-${DOCKER_CLI_VERSION}.tgz" -o /tmp/docker.tgz \
 && tar -xzf /tmp/docker.tgz -C /tmp \
 && install -m 0755 /tmp/docker/docker /usr/local/bin/docker \
 && mkdir -p /usr/local/libexec/docker/cli-plugins \
 && curl -fsSL "https://github.com/docker/buildx/releases/download/v${BUILDX_VERSION}/buildx-v${BUILDX_VERSION}.linux-${BUILDX_ARCH}" -o /usr/local/libexec/docker/cli-plugins/docker-buildx \
 && chmod 0755 /usr/local/libexec/docker/cli-plugins/docker-buildx \
 && curl -fsSL "https://github.com/railwayapp/nixpacks/releases/download/v${NIXPACKS_VERSION}/nixpacks-v${NIXPACKS_VERSION}-${NIXPACKS_ARCH}.tar.gz" -o /tmp/nixpacks.tgz \
 && tar -xzf /tmp/nixpacks.tgz -C /tmp \
 && install -m 0755 /tmp/nixpacks /usr/local/bin/nixpacks \
 && rm -rf /tmp/docker /tmp/docker.tgz /tmp/nixpacks /tmp/nixpacks.tgz \
 && docker --version && nixpacks --version

COPY package*.json ./

RUN npm ci --omit=dev

COPY . .

EXPOSE 5000

CMD ["npm", "start"]
