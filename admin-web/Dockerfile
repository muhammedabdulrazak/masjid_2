FROM node:24-bookworm-slim AS build
WORKDIR /web
COPY admin-web/package*.json ./
RUN npm ci
COPY admin-web/ ./
RUN npm run build

FROM nginx:stable-alpine
COPY infrastructure/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist/ /usr/share/nginx/html/admin/
COPY index.html /usr/share/nginx/html/tv/
COPY assets/ /usr/share/nginx/html/tv/assets/
COPY css/ /usr/share/nginx/html/tv/css/
COPY js/ /usr/share/nginx/html/tv/js/
