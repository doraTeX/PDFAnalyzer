# 同梱サンプル

ブラウザ版では `/samples/` から配信する、検証用の公開資産です。利用者が開いたPDFの保存先ではありません。

- five-distinct-boxes.pdf: ページボックス・回転の検証用。
- pi.pdf: 所有者提供の数式・図形入り文書。和文は原ノ味明朝と原ノ味角ゴシックで組版。
- constitution-vertical.pdf（縦組和文文書 (pLaTeX)）: e-Govの日本国憲法を縦書き組版したサンプル。pLaTeXとdvipdfmxによる出力で、和文フォントの符号化は `Identity-V` です。
- gauche-the-cellist.pdf（縦組・ルビ付き文書 (LuaTeX-ja)）: 宮沢賢治「セロ弾きのゴーシュ」の縦組・二段組。LuaHBTeXとLuaTeX-jaによる出力で、和文フォントは `Identity-H` を使い、座標変換で縦に配置します。ルビと親文字の描画命令やサイズを比較できます。
- unicode-sequences.pdf: Noto Serifの合字・Noto EmojiのZWJシーケンスのサンプル。
- inside-a-pdf.pdf: 文字サイズ・重なった図形・画像の実効解像度を試せる入門サンプル。
- cjk-multilingual.pdf: 日本語・韓国語・簡体字・繁体字と地域別の埋め込みフォントを比較するサンプル。
- underscore.pdf（TeXのアンダースコア）: 同じ `test_data` を7通りの書体指定で `\_` を使って組み、最後の `\verb` と比較します。このPDFでは、前者のアンダースコアは線として描画され、最後の行では文字列に含まれます。
- 1pt_line_tcolorbox.pdf（1ptとtcolorbox）: 「1pt」のFormは内部で線幅を指定しないため、外側の描画状態を引き継ぎます。枠外では既定の1、枠内では直前に指定された0.3985が使われ、枠内では明示的に0.5を指定した線より細くなります。

入門サンプルとCJK多言語文書は、Pillow・ReportLab・FontToolsを用いて `python3 scripts/generate-intro-sample.py FONT_DIR` で再生成できます。`FONT_DIR` には固定版の地域別Noto Sans 4書体を `NotoSansJP.ttf`、`NotoSansKR.ttf`、`NotoSansSC.ttf`、`NotoSansTC.ttf` という名前で置きます。入手先は [第三者資産の出典](../../third_party/SOURCES.md) を参照してください。合字・絵文字サンプルは、HarfBuzzの `hb-shape`、FontTools、pypdf、ReportLabを用いて `python3 scripts/generate-unicode-sample.py /path/to/NotoEmoji.ttf` で再生成できます。生成には [固定版のNoto Emoji](https://github.com/google/fonts/blob/a3ce071dcb9e6fee84b92523b8064a9eee8742ad/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf) と `tests/reference/unicode-sequences.pdf` 内の Noto Serif の合字を使用します。その他のサンプルの生成用ソースは移植元PDFstructureで管理しています。

## 埋め込みフォント

Noto Serif/Emoji、Noto Sans CJK、原ノ味はOFL、Latin ModernはGUST Font License、Computer Modern
Type 1はBlue Sky/AMSの許諾に基づくフォントです。原文通知はリポジトリの
`third_party/`、ビルド成果物では `/licenses/` に同梱します。
これらのフォントはアプリのMIT Licenseへの変更対象ではありません。
