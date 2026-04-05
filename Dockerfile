# 🌌 Antigravity Multi-Stage Dockerfile

# --- Stage 1: Rust Builder (ClawCode Binary) ---
# Pinned to 1-bookworm: prevents Rust 2.x drift while staying on latest 1.x stable
# Pinned to immutable digest for reproducible builds
FROM rust:1-bookworm@sha256:fdb91abf3cb33f1ebc84a76461d2472fd8cf606df69c181050fa7474bade2895 AS rust-builder
WORKDIR /build/claw
COPY claw-code-main/rust/ .
# Install musl toolchain and build a fully static binary (no GLIBC dependency)
RUN apt-get update -qq && apt-get install -y --no-install-recommends musl-tools \
    && rustup target add x86_64-unknown-linux-musl \
    && cargo build --release --target x86_64-unknown-linux-musl

# --- Stage 2: Frontend Builder (React Dashboard) ---
FROM node:22-slim AS frontend-builder
WORKDIR /build
ENV CI=true
RUN npm install -g pnpm && pnpm config set confirmModulesPurge false
# Copy the entire workspace to resolve workspace protocols
COPY Replit-Clone/ ./Replit-Clone/
WORKDIR /build/Replit-Clone
RUN pnpm install --no-frozen-lockfile
WORKDIR /build/Replit-Clone/artifacts/replit-clone
RUN pnpm run build

# --- Stage 3: Backend Builder (API Server) ---
FROM node:22-slim AS backend-builder
WORKDIR /build
ENV CI=true
RUN npm install -g pnpm && pnpm config set confirmModulesPurge false
# Reuse the same workspace-aware build logic
COPY Replit-Clone/ ./Replit-Clone/
WORKDIR /build/Replit-Clone
RUN pnpm install --no-frozen-lockfile
WORKDIR /build/Replit-Clone/artifacts/api-server
RUN node build.mjs

# --- Stage 4: Final Runtime ---
FROM node:22-slim
LABEL maintainer="Antigravity AI"

WORKDIR /app

# Install system dependencies (git for agents, netcat for health checks, python for aider)
RUN apt-get update && apt-get install -y \
    curl \
    git \
    procps \
    python3 \
    python3-pip \
    && rm -rf /var/lib/apt/lists/*

# Install Agent CLIs
RUN npm install -g @anthropic-ai/claude-code
RUN pip3 install aider-chat --break-system-packages

# Set Global PATH for Agent CLIs
ENV PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin:${PATH}"

# Copy Rust Binary
COPY --from=rust-builder /build/claw/target/x86_64-unknown-linux-musl/release/claw /usr/local/bin/claw

# Copy Frontend Assets (served by shell-server)
COPY --from=frontend-builder /build/Replit-Clone/artifacts/replit-clone/dist /app/Replit-Clone/artifacts/replit-clone/dist

# Copy Backend Bundle
COPY --from=backend-builder /build/Replit-Clone/artifacts/api-server/dist /app/Replit-Clone/artifacts/api-server/dist
COPY Replit-Clone/artifacts/api-server/package.json /app/Replit-Clone/artifacts/api-server/package.json

# Copy Launcher Scripts
COPY scripts/ /app/scripts/
COPY shell/ /app/shell/
COPY profile/ /app/profile/
COPY src/calculator/ /app/src/calculator/

# Set up Workspace Volume
RUN mkdir -p /app/ProjectsFolder
VOLUME /app/ProjectsFolder

# Expose Antigravity Ports
EXPOSE 4789 4310

# Default Environment (Can be overridden by .env volume)
ENV ANTIGRAVITY_PORT=4789
ENV ANTIGRAVITY_API_SERVER_PORT=4310
ENV NODE_ENV=production

# Entrypoint: Launch the Shell App
ENTRYPOINT ["node", "scripts/shell-server.mjs"]
