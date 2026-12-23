# ライセンスの適用範囲

ルートLICENSEのMIT License（Copyright (c) 2026 Yusuke Terada）は、
PDF Analyzerの自作部分に適用します。第三者のコード、ライブラリ、WASM、
文字対応表、ICCプロファイル、フォント、画像、商標を再ライセンスするものではありません。
各ファイル・配布パッケージの元の著作権表示と許諾条件を保持してください。
サンプルPDFにも元資料や埋め込みフォントの条件が別途適用されます。
DockerロゴはDocker, Inc.の商標であり、MITは商標の使用許諾を与えません。

## Pyodideのソース

同梱Pyodideは314.0.8（MPL-2.0）です。Pyodide自体への独自変更は行っていません。
MPL対象ソースは、MPL-2.0の条件で以下から取得できます。

- https://github.com/pyodide/pyodide/tree/314.0.8
- https://github.com/pyodide/pyodide/archive/refs/tags/314.0.8.tar.gz

同梱のpyodide-LICENSEと、依存するCPython等の個別通知も参照してください。

## PDF.jsの変更

PDF.js 6.5.438（Apache-2.0）には `scripts/patch_pdfjs.py` により、原本と計装コピーの
描画比較のためQueueOptimizerの無効化と画像サイズ制限の通知を追加しています。
変更後のファイルにも変更通知を付け、上流の著作権・許諾を保持します。

上流ソース: https://github.com/mozilla/pdf.js/tree/v6.5.438

## 通知と確認状況

ビルドされたアプリの `/licenses/` に同梱通知一覧があります。
入手元はSOURCES.md、確認状況・未解決事項はリポジトリのdocs/licenses.mdを参照してください。
ライブラリのライセンス宣言だけで、静的リンクされた全依存物の確認完了とはしていません。

## Native library acknowledgments

This software is based in part on the work of the Independent JPEG Group.

This product includes software developed by the OpenSSL Project
for use in the OpenSSL Toolkit (https://www.openssl.org/).
This product includes cryptographic software written by Eric Young
(eay@cryptsoft.com).

OpenSSL 3.6.2 の許諾は `OpenSSL-3.6.2-LICENSE.txt` を参照してください。
これらの表示は該当部分の帰属を示し、PDF AnalyzerのMITへの変更を意味しません。


Portions of this software are copyright © 2024 The FreeType Project
(https://freetype.org/). All rights reserved.

Pillowのネイティブ依存の通知はpillow-native/、cryptographyのRust依存の通知は
rust/に収録しています。各SOURCE-INVENTORYにバージョンと入手元を記録しています。
