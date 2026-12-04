FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY master-app/backend/package*.json ./
RUN npm ci --omit=dev

COPY master-app/backend/ .
COPY agent-app/ ./agent-app/
COPY nginx/ ./nginx/

RUN mkdir -p /app/data /app/nginx/conf.d \
    && chown -R node:node /app

USER node

EXPOSE 4000
CMD ["node", "server.js"]
