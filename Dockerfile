# Сборка трёх клиентов и запуск сервера. Образ не собирался в среде разработки (там нет сети) — см. README, «Что не проверено».
FROM node:22-slim AS build
WORKDIR /app
COPY package.json tsconfig.json ./
COPY packages ./packages
COPY server ./server
COPY apps ./apps
COPY public ./public
RUN npm install --no-audit --no-fund
RUN cd apps/angular && npm install --no-audit --no-fund && npx ng build
RUN cd apps/vue && npm install --no-audit --no-fund && npx vite build
RUN npx tsx apps/react/build.ts

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/data/rental.db
ARG COMMIT_SHA=dev
ENV COMMIT_SHA=$COMMIT_SHA
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/tsconfig.json ./
COPY --from=build /app/packages ./packages
COPY --from=build /app/server ./server
COPY --from=build /app/apps/react/src ./apps/react/src
COPY --from=build /app/public ./public
COPY --from=build /app/dist ./dist
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "server/src/main.ts"]
