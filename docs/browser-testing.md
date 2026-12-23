# テストと検証方法

## リリース前チェック

- **取り込み漏れ**。リリース候補とローカル・リモートの作業ブランチを照合し、公開対象の修正がすべて候補に入っていることを確認する。cherry-pick や squash でコミットIDが変わっている場合は差分で照合する。未収録の変更があれば、公開対象かどうかを公開前に確認する。
- **表現・表記の統一**。候補のビルドで変更箇所とその周辺を表示し、各言語のUIと関連文書で、句読点、用語、製品名、ボタン名の表記が揃っていることを確認する。HTMLの初期表示と翻訳適用後の両方に同じ文言がある場合は、両方を確認する。

## 実行

```sh
npm ci
npx playwright install chromium
npm run build
npm run preview
```

別ターミナルで `./scripts/test-release.sh` を実行する。Python単体テストとPlaywright全件を実行する。配信先は `BASE_URL=http://localhost:PORT`、実機Chromeは `BROWSER_CHANNEL=chrome` で指定する。Python単体だけは `./scripts/test-python.sh`。

テスト用Python環境は `.venv-tests`。`PYTHON` と `TEST_VENV` で変更できる。`assets.lock.json` で固定したホスト対応wheelを使用する。

ビルド完了後の固定された配布物をテストする。実行中にdistを再ビルドしない。複数のPlaywright実行で出力ディレクトリを共有しない。

WASMの起動やPDF解析を待つテストは、ワークスペースの表示、ファイル名の切り替え、確認ダイアログの表示など、対象の処理が進んだことを示す条件まで待つ。CIで時間のかかる条件には、通常のUI操作とは別に待機時間を指定する。

## 検証範囲

- 構造・フォント・画像・生／展開済みストリーム・グリフを参照JSONと比較する。出典とSHA-256は `tests/reference/provenance.json`。数値は相対1e-10／絶対1e-9の差を許容する。
- 比較用JSONは `scripts/server-reference.py` と `scripts/server-lazy-reference.py` で生成する。許容するWASM固有フィールドは `tests/parity-schema.js` に明記し、欠落や未知フィールドを検出する。
- 同一ブラウザで原本と計装コピーを描画比較する。検索、命令選択、フォント解析、印刷チェック、文書情報、表示履歴、サムネールも確認する。
- 大きな入力・展開量・命令数の続行確認と中止、既存文書の維持、次の解析への復帰を検証する。続行後に旧固定上限で拒否しないことを確認する。
- 循環・不正な入れ子・壊れたPDF・Worker障害を検証する。OSによるタブ全体の終了はWorker単体障害と区別する。
- オフライン準備後の再読み込み・ブラウザ再起動・新規PDF解析、版混在やキャッシュ改変からの復旧を検証する。
- 解析時にPDFをHTTP送信せず、文書由来の外部URLへ通信しないことを確認する。

Safariは実機で解析・描画・フォント・ページ操作を確認する。Chromiumの成功だけでSafariやモバイルの検証済みとはしない。

## テストデータと計測

合成PDFは `scripts/generate-robustness-fixtures.py` で一時ディレクトリへ生成する。非公開PDFやスクリーンショットは配布資産・リポジトリへ含めない。

性能計測は `scripts/measure.mjs` を使う。初回ダウンロードとキャッシュ済み初期化、解析とプレビュー描画を区別する。環境・時間・RSSの計測条件を記録し、別端末の性能保証とはしない。
