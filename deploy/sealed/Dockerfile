# PLA-I3-7 (Corridas selladas): the image a product's sealed runs start in. One image per product, built by the owner
# from the product's repo, warm: its dependencies are fetched into the image, so `pnpm install --offline` in /work is
# quick. It holds Claude Code and what Claude Code's own sandbox needs on Linux (bubblewrap, socat). docs/sealed-runs.md
# is the how-to; nothing in Plania builds or pulls it.
#
# Build it from the product's repo (inside WSL2, where the repo lives), naming the image as settings.sealed.image
# expects (default plania-run-<slug>:latest):
#
#   docker build -f <plania>/deploy/sealed/Dockerfile -t plania-run-<slug>:latest .
#
# Build arguments:
#   NODE_IMAGE            the Node base (the product's own Node major)
#   CLAUDE_CODE_VERSION   the Claude Code version to install: pin one, and rebuild to move it
#
# The run's worktree is mounted at /work, its run folder read-only at /plania/run, Plania's hook scripts read-only at
# /plania/hooks and, for the QA lane only, the scenarios volume read-only at /scenarios. The sign-in arrives as an
# environment variable (CLAUDE_CODE_OAUTH_TOKEN); never bake a credential into the image.
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE}

ARG CLAUDE_CODE_VERSION
RUN test -n "$CLAUDE_CODE_VERSION" || (echo "pass --build-arg CLAUDE_CODE_VERSION=<version>" >&2; exit 1)

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git openssh-client ripgrep bubblewrap socat procps \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && corepack enable

# The node image's own unprivileged user. Runs never get root.
USER node
ENV HOME=/home/node \
    PNPM_HOME=/home/node/.local/share/pnpm \
    DISABLE_AUTOUPDATER=1
ENV PATH="${PNPM_HOME}:${PATH}"

# Warm the product's dependencies from its lockfile alone (pnpm; for npm, copy package-lock.json and run
# `npm ci --ignore-scripts` into a cache instead). The code itself comes from the worktree at run time.
COPY --chown=node package.json pnpm-lock.yaml* /home/node/warm/
RUN if [ -f /home/node/warm/pnpm-lock.yaml ]; then cd /home/node/warm && pnpm fetch; fi

WORKDIR /work
