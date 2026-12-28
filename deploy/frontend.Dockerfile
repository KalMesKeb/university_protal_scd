# One recipe, one image per frontend (build arg APP): build with Node, serve with nginx.
FROM node:24-alpine AS build
ARG APP
WORKDIR /app
COPY package.json package-lock.json ./
COPY tools/build.mjs ./tools/
COPY frontend/${APP} ./frontend/${APP}
RUN npm ci --workspace=@portal/${APP} --include-workspace-root && node tools/build.mjs ${APP}

FROM nginx:1.28-alpine
ARG APP
COPY deploy/static.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/${APP}/dist /usr/share/nginx/html
EXPOSE 8080
