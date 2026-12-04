FROM node:22-bookworm-slim

WORKDIR /app

# Store Playwright's Chromium binary in a stable runtime path
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package*.json ./
RUN npm ci

# Install Chromium and all required OS shared libraries for headless scanning
RUN npx playwright install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/*

COPY tsconfig.json ./
COPY src ./src

RUN npm run build \
  && npm prune --omit=dev

ENV NODE_ENV=production
EXPOSE 4000

CMD ["npm", "start"]
