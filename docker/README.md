# 3通りの利用方法

## 1. 公開サイトで使う

https://pdfanalyzer.doratex.jp/ を開きます。
「オフライン利用の準備」後は、新しいPDFもオフラインで解析できます。

## 2. Dockerイメージを取得してセルフホスト

Dockerを起動し、配布イメージを取得してからコンテナを起動します。

```sh
docker pull doratex/pdfanalyzer:latest
docker run -d --name pdfanalyzer -p 127.0.0.1:8080:8000 doratex/pdfanalyzer:latest
```

http://localhost:8080/ を開きます。終了は `docker stop pdfanalyzer`。
再開は `docker start pdfanalyzer`、削除は停止後に `docker rm pdfanalyzer` です。
バージョンを固定する場合は、両コマンドの `latest` を公開済みのバージョンタグ（例 `0.1.0`）に置き換えます。

Compose v2を使う場合は、イメージの取得後にリポジトリのルートで次を実行します。

```sh
PDFANALYZER_IMAGE=doratex/pdfanalyzer:latest docker compose -f docker/compose.yaml up -d --wait
PDFANALYZER_IMAGE=doratex/pdfanalyzer:latest docker compose -f docker/compose.yaml down
```

## 3. Dockerイメージを自分でビルド

ソース一式を取得し、リポジトリのルートで次を実行します。
必要なのはDocker（BuildKit対応）だけです。Git cloneでもソースZIPの展開でも構いません。
初回ビルドでは依存物をダウンロードするためネットワーク接続が必要です。

```sh
docker build -f docker/Dockerfile -t pdfanalyzer:local .
docker run -d --name pdfanalyzer -p 127.0.0.1:8080:8000 pdfanalyzer:local
```

http://localhost:8080/ を開きます。

Compose v2を使う場合は、上の `docker run` の代わりに以下で起動・停止できます。

```sh
docker compose -f docker/compose.yaml up -d --wait
docker compose -f docker/compose.yaml logs --tail 50
docker compose -f docker/compose.yaml down
```

Composeはローカルの `pdfanalyzer:local` を使います。別イメージは `PDFANALYZER_IMAGE`、
ポートは `PDFANALYZER_PORT`（既定8080）で指定できます。後続操作にも同じ値を指定してください。
取得済みイメージを使う設定のため、自動pullはしません。

## コンテナの権限を絞って起動する

ルートファイルシステムを読み取り専用にし、Linuxの追加権限を外す場合は、通常の `docker run` に代えて次を実行します。Nginxの一時ファイルは `/tmp` のメモリ領域に書き込みます。

```sh
docker run -d --name pdfanalyzer -p 127.0.0.1:8080:8000 \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:rw,noexec,nosuid,size=16m,uid=101,gid=101 \
  doratex/pdfanalyzer:latest
```

自分でビルドしたイメージを使う場合は末尾のイメージ名を `pdfanalyzer:local` に置き換えます。同梱のComposeにも読み取り専用と権限制限の設定が含まれます。

## 複数CPU向けのビルド

Bashが使える環境では補助スクリプトも利用できます。

```sh
./scripts/build-docker.sh --platform linux/amd64,linux/arm64 --tag pdfanalyzer:local
```

または直接:

```sh
docker buildx build --platform linux/amd64,linux/arm64 --load \
  -f docker/Dockerfile -t pdfanalyzer:local .
```

## 配信と更新

どの方法でもPDFはブラウザ内で解析し、配信サーバーには送信・保存しません。
コンテナのメモリ上限は静的配信用で、解析時のメモリはブラウザ側が使用します。

同梱設定はlocalhostだけに公開します。別端末へ配信する場合はHTTPSリバースプロキシから
8000番へ転送し、配信側のCSP・COOP・COEP・CORPヘッダーを保持してください。
localhost以外のHTTPではService Worker等の機能が使えません。

Docker Hub版の更新では、新しいイメージを取得してコンテナを作り直します。

```sh
docker pull doratex/pdfanalyzer:latest
docker stop pdfanalyzer
docker rm pdfanalyzer
```

このあと、上記の `docker run` で起動します。Composeの場合は、取得後に起動コマンドをもう一度実行します。
ブラウザで開いているPDFを閉じると、新版を利用できます。

## ファイルの役割

- `Dockerfile`: 依存取得・アプリビルドのステージと、非rootのNginx配信ステージ。
- `nginx.conf`: 汎用静的配信、MIME・セキュリティヘッダー・healthz。
- `compose.yaml`: localhost用。読み取り専用・一時領域のみ書き込み可能。
- `core-files.json`: Pythonコア・データの配布対象一覧。Git履歴をイメージへ送らない。
- `../scripts/build-docker.sh`: Docker Buildxの補助スクリプト。

開発時にapp配下のファイルを追加・削除したら、`core-files.json`と`.dockerignore`の
配布対象も更新してください。ホスト上での開発用ビルドは引き続き `npm run build` で、
Git管理対象を使用します。Dockerビルドは明示した一覧を使用します。

## コンテナのライセンスと対応ソース

ベースイメージのパッケージ一覧と第三者通知は、コンテナの
`/usr/share/licenses/pdfanalyzer-runtime/` にあります。ソース配布用の
タグは実行用イメージと同じバージョンに `-sources` を付けます。

```sh
docker pull doratex/pdfanalyzer:0.1.0-sources
source_container=$(docker create doratex/pdfanalyzer:0.1.0-sources /bin/false)
docker cp "$source_container:/alpine-corresponding-sources.tar.gz" .
docker rm "$source_container"
```
