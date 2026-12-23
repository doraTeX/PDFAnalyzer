# 通知原文の入手元

- pyodide-LICENSE: https://github.com/pyodide/pyodide/blob/314.0.8/LICENSE
- cpython-LICENSE: https://github.com/python/cpython/blob/v3.14.2/LICENSE

## qpdf・暗号ライブラリ・フォント

- qpdf 12.4.4: `@wasm-zoo/qpdf` 1.0.0 の browser-full 配布物を使用する。npm パッケージの `LICENSES/`、`BUILDINFO.txt`、`provenance.json` と SBOM をビルド時に収録する。qpdf の `--copyright` 出力は `qpdf-COPYRIGHT` に収録する。
  https://github.com/ttomohisa/wasm-zoo/releases/tag/qpdf-v1.0.0
- qpdf-emscripten-LICENSE: https://github.com/emscripten-core/emscripten/blob/6.0.8/LICENSE
- OpenSSL-3.6.2-LICENSE.txt: https://github.com/openssl/openssl/blob/openssl-3.6.2/LICENSE.txt
  採用した cryptography 47.0.0 の WASM 版が報告する OpenSSL のバージョンは 3.6.2。
- cryptography-Rust-SOURCE-SBOM.json: 採用 wheel に同梱された CycloneDX SBOM の原文。Rust クレートの許諾は下記を参照。
- NotoEmoji-LICENSE.txt / NotoSerif-LICENSE.txt: 移植元のsamples/unicode-sequences/OFL-*.txt。
- NotoSansCJK-LICENSE.txt: CJK多言語文書に埋め込む地域別フォントのOFL原文。Google Fontsの同一コミットから取得した [JP](https://github.com/google/fonts/tree/a3ce071dcb9e6fee84b92523b8064a9eee8742ad/ofl/notosansjp)・[KR](https://github.com/google/fonts/tree/a3ce071dcb9e6fee84b92523b8064a9eee8742ad/ofl/notosanskr)・[SC](https://github.com/google/fonts/tree/a3ce071dcb9e6fee84b92523b8064a9eee8742ad/ofl/notosanssc)・[TC](https://github.com/google/fonts/tree/a3ce071dcb9e6fee84b92523b8064a9eee8742ad/ofl/notosanstc)のOFL.txtは同一。生成には各可変フォントのウェイト400を使用する。
- 同梱サンプルのNoto Emojiは、[Google Fontsの固定版](https://github.com/google/fonts/tree/a3ce071dcb9e6fee84b92523b8064a9eee8742ad/ofl/notoemoji)のRegular相当をサブセット化したもの。OFL.txtは同梱のNotoEmoji-LICENSE.txtと一致する。
  https://github.com/google/fonts/tree/main/ofl/notoemoji
  https://github.com/google/fonts/tree/main/ofl/notoserif
- HaranoAji-LICENSE: https://github.com/trueroad/HaranoAjiFonts/blob/master/LICENSE
- LatinModern-GUST-FONT-LICENSE.txt / LatinModern-SOURCE.txt:
  https://ftp.riken.jp/CTAN/fonts/lm/doc/fonts/lm/GUST-FONT-LICENSE.TXT
  https://ftp.riken.jp/CTAN/fonts/lm/doc/fonts/lm/README-Latin-Modern.TXT
- ComputerModern-BlueSky-NOTICE.txt: ローカルTeX Liveのdoc/fonts/bluesky/README。
  電子的文書への埋め込み・頒布を許可する原文を保持。

追加ファイルのハッシュはNOTICE-INVENTORY.jsonに記録。


## Rust・画像ライブラリ

- Rust: `rust/SOURCE-INVENTORY.json` に、採用 wheel の SBOM と照合した公式 crates.io アーカイブの入手元と許諾原文のハッシュを記録する。cryptography のワークスペース内クレートには、同 wheel の Apache/BSD 通知を適用する。
- Pillow: Pyodide 314.0.8 が提供する Pillow 12.2.0 の WASM wheel を使用する。PIL.features の報告を固定レシピと Emscripten 5.0.3 の ports と照合した。JPEG は API 報告 9.0、ports 指定 9f。libpng は ports 指定 1.6.55。採用した原文の入手元とハッシュは `pillow-native/SOURCE-INVENTORY.json` に記録する。
