# One recipe, one image per service (build arg SERVICE). Node runs the TypeScript sources directly.
FROM node:24-alpine
ARG SERVICE
ENV NODE_ENV=production PORT=3000 SERVICE=$SERVICE
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/platform ./shared/platform
COPY services/${SERVICE} ./services/${SERVICE}
RUN npm ci --omit=dev --workspace=@portal/${SERVICE} && mkdir /data && chown node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["sh", "-c", "exec node services/$SERVICE/src/main.ts"]
