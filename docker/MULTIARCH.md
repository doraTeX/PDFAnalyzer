# 複数アーキテクチャ向けビルド

リポジトリルートで実行する。

```sh
./scripts/build-docker.sh --platform linux/amd64,linux/arm64 --tag pdfanalyzer:local
```

複数プラットフォームのイメージをローカルにロードするにはcontainerd image storeを使用する。各アーキテクチャで起動し、healthz、サンプル解析、オフライン再起動を確認する。起動オプションは [セルフホスト手順](README.md) を参照。
