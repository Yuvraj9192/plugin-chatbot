# --- build the admin panel ---
FROM node:22-alpine AS admin
WORKDIR /app/admin
COPY admin/package*.json ./
RUN npm ci --no-audit --no-fund
COPY admin ./
RUN npm run build

# --- runtime: API + widget + admin panel in one container ---
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY server/package*.json server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund
COPY server server
COPY widget/widget.js widget/widget.js
COPY wp-plugin/ai-shop-assistant wp-plugin/ai-shop-assistant
COPY --from=admin /app/admin/dist admin/dist
USER node
EXPOSE 4000
CMD ["node", "server/src/index.js"]
