# Rowjow City creator edit (Video and Media): Remotion draws the picture of a short from edit.json.
# Remotion licence: free for an individual or a company of up to 3 people (joe chose it, 20 Dec 2026).
# Runs with no network, no capabilities and a read-only root; only the job folder is writable.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends libnss3 libdbus-1-3 libatk1.0-0 libgbm1 libasound2 libxrandr2 \
    libxkbcommon0 libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && npx remotion browser ensure
COPY tsconfig.json bundle.mjs render.mjs ./
COPY src ./src
# Bundle once; then the bundle's public folder points at the job folder, so a render reads that job's files.
RUN node bundle.mjs /app/build /app/empty-public && rm -rf /app/build/public && ln -s /job /app/build/public
ENV HOME=/tmp
