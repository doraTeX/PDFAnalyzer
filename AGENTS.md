# Repository guidance

`docs/` にはアプリの仕様・設計・ビルド・テスト・運用方法を置きます。変更とあわせて関係する文書を更新してください。

`app/` に配布対象ファイルを追加・削除した場合は、`docker/core-files.json` と `.dockerignore` を更新してください。検証には同梱サンプルまたは合成データを使います。

リリースを準備するときは [リリース前チェック](docs/browser-testing.md#リリース前チェック) を実施します。
