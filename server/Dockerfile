# Approdo on a plain server, as a container. No npm install: the application and the server use only what Node brings.
# Build from the root of the repository:  docker build -f server/Dockerfile -t approdo .
# The data lives in the volume /data (one SQLite file). Settings come from environment variables (see server/env.example).
FROM node:22-slim

WORKDIR /app
COPY package.json site.config.js ./
COPY src ./src
COPY public ./public
COPY server ./server

# The data folder belongs to the unprivileged user that runs the server, so a new named volume inherits the right owner.
RUN mkdir -p /data && chown node:node /data
USER node

# Inside a container the proxy reaches the server over the network, so it listens on every interface. Publish the port
# only to 127.0.0.1 of the host (see server/docker-compose.yml): the reverse proxy of the host is the only visitor.
ENV HOST=0.0.0.0 PORT=8080 DB_PATH=/data/approdo.sqlite
VOLUME /data
EXPOSE 8080

# /healthz answers "ok" when the database file answers; it needs no Host name.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# SIGTERM from "docker stop" is handled: requests in progress finish, then the database is closed.
CMD ["node", "--disable-warning=ExperimentalWarning", "server/server.mjs"]
