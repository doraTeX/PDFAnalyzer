#!/usr/bin/env bash
# 静的資産をビルドし、Dockerイメージをローカルにロードする。pushはしない。
set -euo pipefail
cd "$(dirname "$0")/.."
image=pdfanalyzer:local
platform=""
while (($#)); do
  case "$1" in
    --tag|--platform)
      if (($# < 2)) || [[ -z "$2" || "$2" == --* ]]; then
        printf '値が必要です: %s\n' "$1" >&2; exit 2
      fi
      if [[ "$1" == --tag ]]; then image=$2; else platform=$2; fi
      shift 2 ;;
    --help|-h)
      printf '%s\n' 'Usage: ./scripts/build-docker.sh [--tag pdfanalyzer:local] [--platform linux/amd64,linux/arm64]' '既定はホストと同じアーキテクチャ。ビルドしたイメージはローカルにロードし、公開しません。'
      exit 0 ;;
    *) printf '不明な引数: %s\n' "$1" >&2; exit 2 ;;
  esac
done
command -v docker >/dev/null
docker info >/dev/null
docker buildx version >/dev/null
args=(--load --tag "$image" --file docker/Dockerfile)
if [[ -n "$platform" ]]; then args+=(--platform "$platform"); fi
docker buildx build "${args[@]}" .
printf 'ローカルビルド完了: %s\n' "$image"
