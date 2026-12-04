# 配布ライセンス

ビルド時にwheel内と同梱データのLICENSE/COPYING/NOTICE/SOURCEを`dist/licenses/`へ保存する。

- PDF.js: Apache-2.0（同梱LICENSE）
- Pyodide: MPL-2.0。CPython、Emscripten、各wheelには個別のライセンスがある。
- qpdf: Apache-2.0 / Artistic-2.0。採用WASMパッケージのラッパーはISC。ラッパーのISC原文とqpdf自身の`--copyright`出力を同梱する。
- pypdf: BSD-3-Clause
- fontTools: MIT
- pdfminer.six: MIT
- Pillow 11.3.0: MIT-CMU（採用wheelのLicense-Expression）
- cryptography: Apache-2.0またはBSD-3-Clause。バンドルされた暗号ライブラリの通知もwheelのライセンスを参照。
- Adobe CMap/CID、Unicodeデータ: `app/data/`の原文通知を保持。
- サンプル: `app/samples/README.md`の由来を維持。

自作部分はMIT（Copyright (c) 2026 Yusuke Terada）。ルートLICENSEを参照。第三者部分には元の許諾が引き続き適用される。npmラッパーとネイティブ依存の通知の最終確認事項は`third_party/SOURCES.md`に記録。

## 通知の管理

PDF.jsの変更通知、CMap・Unicode、サンプル内埋め込みフォントの許諾を保持する。ネイティブ依存の通知は `third_party/pillow-native/`、Rustクレートの通知と固定バージョン・ハッシュは `third_party/rust/SOURCE-INVENTORY.json` に収録する。依存更新時は実際の配布バイナリの構成と通知を照合する。

自作部分のMITは第三者部分の許諾を置き換えない。PyodideのMPL、PDF.jsのApache通知、DockerのNginx/Alpine層の個別条件を維持する。

## 配布時の確認事項

- npm/WASMの再現ビルド完全一致は未確認。通知の収録とバイナリ再現性の検証は区別する。
- Docker配信イメージには、固定したNginx/Alpineベースのパッケージ一覧と第三者通知を `/usr/share/licenses/pdfanalyzer-runtime/` に同梱する。ベースイメージを変更する場合は [収録一覧](../docker/runtime-notices/README.md) と対応ソースを更新する。

これらはWeb配信にも適用される。具体的な出典と依存一覧は `third_party/SOURCES.md` を参照する。
