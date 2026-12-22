# The keeper, for an always-on host such as Railway. Build from the repository root:
#   docker build -f keeper/Dockerfile .
# Keep /data on a volume: the keeper's database (prices, odds, quotes, results, $WIG snapshots) lives there.
FROM node:24-slim
WORKDIR /repo
RUN corepack enable
# Workspace manifests first, so dependencies are cached until they change. Only the keeper's are installed.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY app/package.json app/
COPY program/package.json program/
COPY program/client/package.json program/client/
COPY keeper/package.json keeper/
RUN pnpm install --frozen-lockfile --filter "@wig/keeper..."
COPY program/client program/client
COPY keeper keeper
WORKDIR /repo/keeper
ENV DB_PATH=/data/keeper.db API_HOST=0.0.0.0 NODE_ENV=production
# Hosts give the port in PORT. KEEPER_KEYPAIR and KEEPER_API_TOKEN come from the host's secret variables.
CMD ["sh", "-c", "mkdir -p \"$(dirname \"$DB_PATH\")\" && API_PORT=${PORT:-8787} exec node_modules/.bin/tsx src/main.ts"]
