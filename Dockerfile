# 🌌 Antigravity Multi-Stage Dockerfile

# --- Stage 1: Rust Builder (ClawCode Binary) ---
FROM rust:latest as rust-builder
WORKDIR /build/claw
COPY claw-code-main/rust/ .
RUN cargo build --release

# --- Stage 2: Frontend Builder (React Dashboard) ---
FROM node:22-slim as frontend-builder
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
FROM node:22-slim as backend-builder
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
COPY --from=rust-builder /build/claw/target/release/claw /usr/local/bin/claw

# Copy Frontend Assets (served by shell-server)
COPY --from=frontend-builder /build/Replit-Clone/artifacts/replit-clone/dist /app/Replit-Clone/artifacts/replit-clone/dist

# Copy Backend Bundle
COPY --from=backend-builder /build/Replit-Clone/artifacts/api-server/dist /app/Replit-Clone/artifacts/api-server/dist
COPY Replit-Clone/artifacts/api-server/package.json /app/Replit-Clone/artifacts/api-server/package.json

# Copy Launcher Scripts
COPY scripts/shell-server.mjs /app/scripts/shell-server.mjs
COPY scripts/shell-app.sh /app/scripts/shell-app.sh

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
