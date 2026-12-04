# PDF Analyzer — ブラウザ版

PDFstructureの解析・閲覧機能をPyodideとqpdf WASMでブラウザ内で提供するアプリです。
PDFのアップロードAPIは存在せず、利用者PDFはWorkerのメモリ内で処理します。

```sh
npm ci
npm run build
npm run preview
# http://localhost:8011/
npm test
```

Node.js 24以降とビルド用Python 3が必要です。`PYTHON`でPythonのパスを指定できます。
配布資産はビルド時に取得・ハッシュ検証し、実行時に外部CDN/PyPIへアクセスしません。

開発者向けには [仕様](docs/specification.md)、[テストと検証方法](docs/browser-testing.md)、[配布手順](docs/browser-deployment.md) を参照してください。

## 使い方

1. [公開サイト](https://pdfanalyzer.doratex.jp/)を開く。
2. Docker Hubから `doratex/pdfanalyzer` を取得してセルフホストする。
3. [ソースからDockerイメージをビルド](docker/README.md)してセルフホストする。

### Docker Hubから取得して起動する

Dockerを起動し、次を実行します。配布イメージは `linux/amd64` と `linux/arm64` に対応します。

```sh
docker pull doratex/pdfanalyzer:latest
docker run -d --name pdfanalyzer -p 127.0.0.1:8080:8000 \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=16m,uid=101,gid=101 \
  doratex/pdfanalyzer:latest
```

ブラウザで [http://localhost:8080/](http://localhost:8080/) を開きます。停止は `docker stop pdfanalyzer`、再開は `docker start pdfanalyzer` です。

[更新・バージョンの固定・Composeでの起動](docker/README.md)

## ライセンス

自作のコード・ドキュメントは [MIT License](LICENSE)（Copyright (c) 2026 Yusuke Terada）です。
第三者のコード、WASM、データ、フォント、商標はMITへの変更対象ではありません。
[適用範囲と第三者通知](third_party/README.md)、[依存ライセンスの確認状況](docs/licenses.md) を参照してください。
ビルド時に原文通知を `dist/licenses/` へ同梱します。

## リリース前の全件テスト

`npm run build` 後、別ターミナルで `npm run preview` を起動し、`./scripts/test-release.sh` を実行する。Python単体テストとPlaywright全件が成功することをデプロイ条件とする。配信先を変える場合は `BASE_URL=http://localhost:PORT ./scripts/test-release.sh`。

Python単体テストだけは `./scripts/test-python.sh`。Python 3.13とvenvを使い、`assets.lock.json`で固定しビルド時に検証した`vendor/python-wheels/*.whl`（pypdf 6.20.1等）を専用の`.venv-tests`へ導入する。ブラウザ用ネイティブwheelはホストへ導入しない。`PYTHON`と`TEST_VENV`で実行Python・venvの場所を指定できる。

サーバー版比較では既存フィールドの値・数値許容誤差を維持する。WASM固有の許可リストは`tests/parity-schema.js`に限定し、追加フィールドの欠落・未知フィールドは失敗する。印刷チェック版3の追加3群は個別テストで検証する。
