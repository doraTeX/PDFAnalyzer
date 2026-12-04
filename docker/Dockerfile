# ビルドツールはホストのCPUで動かし、配信イメージだけを対象CPUごとに生成する。
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5 AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY assets.lock.json LICENSE ./
COPY scripts/ scripts/
COPY app/ app/
COPY browser/ browser/
COPY third_party/ third_party/
COPY docker/core-files.json docker/core-files.json
ENV PYTHON=python3 CORE_FILE_MANIFEST=docker/core-files.json
RUN npm run build

FROM nginx:1.28-alpine@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236
COPY --from=build /src/dist/ /usr/share/nginx/html/
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/runtime-notices/ /usr/share/licenses/pdfanalyzer-runtime/
USER 101:101
EXPOSE 8000
HEALTHCHECK --interval=5s --timeout=2s --retries=6 CMD wget -q -O /dev/null http://127.0.0.1:8000/healthz || exit 1
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
