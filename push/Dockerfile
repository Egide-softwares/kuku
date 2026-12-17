# Sends push messages. Build it from the repository root: docker build -f push/Dockerfile .
FROM node:24-alpine
WORKDIR /app/push
COPY push/package.json push/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY push/sender.ts ./
COPY src/domain/alert-text.ts /app/src/domain/
COPY src/i18n/locales /app/src/i18n/locales
USER node
CMD ["node", "sender.ts"]
