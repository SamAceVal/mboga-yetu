# One container serves the API and the website. The Android app talks to the same server.
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:24-alpine
WORKDIR /srv/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=web /web/dist /srv/web/dist
ENV PORT=8080 DB_FILE=/data/mboga.db WEB_DIST=/srv/web/dist
VOLUME /data
EXPOSE 8080
CMD ["npm", "start"]
