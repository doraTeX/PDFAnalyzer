# 通知原文の入手元

- pyodide-LICENSE: https://github.com/pyodide/pyodide/blob/0.29.5/LICENSE
- cpython-LICENSE: https://github.com/python/cpython/blob/v3.13.2/LICENSE
- qpdf-LICENSE: https://github.com/qpdf/qpdf/blob/v12.2.0/LICENSE.txt
- qpdf-COPYRIGHT: 同梱qpdf 12.2.0 WASMの `--copyright` 出力（`scripts/measure.mjs` で取得）

qpdf-wasmのISC通知は `qpdf-wasm-LICENSE` に収録する。


## qpdf・暗号ライブラリ・フォント

- qpdf-wasm 0.3.0のnpm gitHead: e661db2d17e391a9fbe6b350b4ea6dbd8c385891。
  https://github.com/neslinesli93/qpdf-wasm/tree/e661db2d17e391a9fbe6b350b4ea6dbd8c385891
  このコミットのDockerfile/build.shはzlibとlibjpeg-turboの静的リンクを指定。
  npm tarballはISCを宣言している。上記コミットの直後に、ソースを変更せずLICENSEだけを追加した [上流コミット](https://github.com/neslinesli93/qpdf-wasm/commit/5cbd7242c6de3704a9997b29b637f8f10805d2e7) からISC原文を取得。
- qpdf-zlib-LICENSE.txt: 以下のzlib.h先頭コメントを改変せず抜粋。
  https://github.com/madler/zlib/blob/21767c654d31d2dccdde4330529775c6c5fd5389/zlib.h
- qpdf-libjpeg-turbo-LICENSE.md / qpdf-libjpeg-IJG-NOTICE.txt:
  https://github.com/ImageMagick/jpeg-turbo/tree/7aa2a898c564041a24b09d0a6e780aaa632d08d3
  のLICENSE.md / README.ijg。
- OpenSSL-1.1.1w-LICENSE:
  https://github.com/openssl/openssl/blob/OpenSSL_1_1_1w/LICENSE
  採用cryptography wheelのcryptography.libs/libcrypto.so内に
  `OpenSSL 1.1.1w  11 Sep 2023` を確認。OpenSSL 3のApache-2.0と取り違えない。
- cryptography-Rust-SOURCE-SBOM.json: 採用wheel内のdist-info/sbomsから原文コピー。
  42コンポーネントを列挙。SBOMは許諾原文そのものではない。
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

- Rust: `rust/SOURCE-INVENTORY.json` の固定バージョンの公式crates.ioアーカイブ。
  35クレートの原文66ファイルを無改変で保存。残る7ワークスペースクレートは
  cryptography 46.0.3のApache/BSD通知対象。
- Pillow native: `pillow-native/SOURCE-INVENTORY.json` に各原文のURLとハッシュ。
  採用wheelのPIL.featuresとPillow 11.3.0レシピ、Emscripten 4.0.9 portsを照合。
  JPEGはAPI報告9.0＋ports指定9f、libpngはports指定1.6.39。
  バイナリ再現一致は未検証。詳細・残事項はdocs/licenses.mdを参照。
