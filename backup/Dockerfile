# Makes and restores backups. Build it from the repository root: docker build -f backup/Dockerfile .
FROM node:24-alpine
RUN apk add --no-cache postgresql17-client
WORKDIR /app
COPY backup/*.ts ./
# Owned by the user below, so a new Docker volume mounted here is writable.
RUN mkdir /backups && chown node:node /backups
USER node
CMD ["node", "backup.ts"]
