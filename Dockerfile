# Stage 1: build the static site with the project's Node toolchain.
FROM node:24-alpine AS build
WORKDIR /app

# Copy the lockfile and manifests first so dependency installation stays cached while source changes.
# sharp ships prebuilt platform packages and none of the install scripts is needed to build this tree.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# Build the production site and its release legal pages into /app/dist.
COPY . .
RUN PETIT_RELEASE=1 npm run build

# Stage 2: serve the built files with Alpine's nginx package as its unprivileged user.
FROM alpine:3.23 AS prod
RUN apk add --no-cache nginx

# dist/ is the only build output the runtime needs.
COPY --from=build /app/dist /usr/share/nginx/html

# nginx config lives under container/nginx/; security-headers.conf is generated from the headers
# policy by `npm run legal:headers`, like public/_headers.
COPY container/nginx/nginx.conf /etc/nginx/nginx.conf
COPY container/nginx/security-headers.conf /etc/nginx/security-headers.conf
COPY container/nginx/default.conf /etc/nginx/conf.d/default.conf

# The static hosts read these two as configuration and nginx does not, so keep them out of the webroot.
RUN rm -f /usr/share/nginx/html/_headers /usr/share/nginx/html/_redirects

# Build identity labels are supplied from the committed build stamp (see scripts/build-info.json).
ARG APP_VERSION=dev
ARG BUILD_NUMBER=dev
ARG BUILD_SHA=dev
ARG BUILD_DATE=
LABEL org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${BUILD_SHA}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      com.petitmaker.build-number="${BUILD_NUMBER}"

# The image listens on 8080 (see container/nginx/default.conf) and runs as the nginx user.
EXPOSE 8080
USER nginx
CMD ["nginx", "-g", "daemon off;"]
