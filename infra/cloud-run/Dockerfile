FROM node:24-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/mcp-worker/package.json apps/mcp-worker/package.json
COPY apps/whatsapp-service/package.json apps/whatsapp-service/package.json
RUN npm ci --ignore-scripts

COPY apps/whatsapp-service apps/whatsapp-service
RUN npm run build --workspace @zaprelay/whatsapp-service \
  && npm prune --omit=dev

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/whatsapp-service/package.json ./apps/whatsapp-service/package.json
COPY --from=build /app/apps/whatsapp-service/dist ./apps/whatsapp-service/dist

RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "apps/whatsapp-service/dist/index.js"]
