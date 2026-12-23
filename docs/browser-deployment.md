# 静的配信

配布物は `dist/` の静的ファイル。解析はブラウザのWorkerで行う。Dockerでの配信・セルフホストは [Docker手順](../docker/README.md) を参照する。

## 配信条件

専用オリジンを使い、信頼しない別コンテンツと共有しない。HTTPSで配信する（localhostは開発用）。WASMのMIME型は `application/wasm`、webmanifestは `application/manifest+json`。

`dist/_headers` のCSP、COOP/COEP/CORP、nosniff、Referrer-Policy、Permissions-Policyをホスト側で設定する。DockerのNginx設定はこれらを提供する。HTMLのCSP metaだけではframe-ancestorsやCOOP/COEPを代替できない。

HSTSはTLSを終端するホストで設定する。`max-age=31536000` はブラウザに1年間HTTPS利用を記憶させる。includeSubDomainsやpreloadは対象範囲を別途判断する。解除はHTTPSで `max-age=0` を配信する。

## 更新と復旧

公開前に [リリース前チェック](browser-testing.md#リリース前チェック) と全件テストを行う。

Service Workerは版ごとの固定マニフェストと資産ハッシュを検証する。利用者PDFはキャッシュしない。別のアプリタブが開いている場合は切り替えを保留し、閉じるよう案内する。保存済みの版を更新する場合は、自動切り替えに備えて、インストール時点で新版一式を検証して保存する。詳細は [ビルドと実行](browser-build.md)。

切り替え前に設定と旧配布イメージを保持し、対象サービスのみ更新する。healthz、公開HTTPS、MIME・ヘッダー、サンプル解析とオフライン再起動を確認する。問題時は旧イメージと設定へ戻す。ブラウザ内で削除された保存値はサーバーのロールバックでは復元できない。

更新操作の進捗と、他のブラウザタブによる待機を画面に表示する。切り替えの応答が途絶えた場合は、画面操作を再開して再試行できる。

新版の確認はアクセス時、オンライン復帰時、タブが再表示された時に行う。再表示による確認は最短60秒間隔とし、オフライン・取得失敗時は保存版での利用を継続する。版は配布資産とService Workerの内容から計算したハッシュで識別し、サーバーが配信する異なる版を更新候補とする（数値の大小比較ではない）。
