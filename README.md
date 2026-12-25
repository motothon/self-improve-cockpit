# self-improve-cockpit

エージェント自己改善の可視化コックピット（Self-Improve Cockpit）。
Wave 単位の JSONL ログと v0 互換ファイルを読み込み、通信簿・素モデル比較・ルール棚卸しをローカルで確認します。

## 要件

- Node.js 20+（外部 npm 依存なし）

## 起動

```bash
node server.mjs
```

ブラウザで [http://127.0.0.1:4173](http://127.0.0.1:4173) を開きます（ポートは環境変数 `PORT` で上書き可）。

- **デモモード**（既定）: ヘッダーのモードを「デモ」にする。`demo-data/` を読み、書き戻しはドライラン（実ファイルは変更しない）。
- **実ファイルモード**: モードを「実ファイル」にする。`config.json` の監視パスを読み、承認適用時のみ許可パス内へ原子的に書き戻す。

横断フィルタ（全プロジェクト横断 / 実務のみ / ベンチのみ / 個別案件）を切り替えると、4タブすべてが `GET /api/dashboard` の再取得で連動します。歯車から `GET/PUT /api/config` で監視パスと文字数上限を編集できます。

## コマンド

```bash
npm test                         # node --test
node server.mjs                  # ローカル HTTP（既定 127.0.0.1:4173）
node scripts/log-run.mjs --help  # 1 Wave＝1 JSONL 追記ラッパー
```

### CLI（`scripts/log-run.mjs`）

1 Wave＝1 ファイルの JSONL へ 1 行追記します。

```bash
node scripts/log-run.mjs \
  --project-id demo-web-app --wave-id wave-99 --category work \
  --domain-tag api --model-version model-a-1.1 --rubric-version v1.0 \
  --blame agent --event-type outcome \
  --set lesson_id=L-099 --set tag=example --set outcome=missed \
  --set evidence_ref=note-1 --set note='example miss' \
  --runs-dir demo-data/repos/demo-web-app/runs
```

`--dry-run` で検証のみ、`--stdin` / `--json` でイベント JSON を渡せます。追記後に UI を実ファイルモードで開くと反映されます。

## 構成

| パス | 役割 |
|---|---|
| `AGENTS.md` | リポジトリ規約・公開リポジトリ厳守事項 |
| `src/schema.js` | 共通必須キー・列挙値・イベント検証 |
| `src/parsers/` | JSONL / v0 TSV / v0 Markdown / ワークスペースローダ |
| `src/scoring.js` | 3役×4軸×25点の通信簿（冤罪除外つき） |
| `src/analytics.js` | 素モデル比較・横断集計・候補抽出 |
| `src/writer.js` | unified diff・文字数ゲート・安全な書き戻し |
| `server.mjs` | ローカル HTTP サーバ＆ API |
| `config.json` | 監視パスと文字数上限 |
| `public/` | Vanilla ESM 4タブ UI（`index.html` / `styles.css` / `app.js` ほか） |
| `scripts/log-run.mjs` | Wave JSONL 追記 CLI |
| `demo-data/` | 公開安全な初回起動デモデータ |
| `test/` | `node:test` 境界値・公開安全・UI テスト |
| `.github/workflows/ci.yml` | Node 20 で `npm test` |

## 画面（4タブ）

1. **いま見るべき現場** — 成果サマリー、確認レベルバッジ、やりすぎ検知、原因切り分け、TOP3、2ペイン承認（diff プレビュー／1-in 1-out）、事後成績表
2. **3役の通信簿** — 3役×4軸、severity 色分け、冤罪除外ログ
3. **推移と素モデル比較** — インライン SVG 3系列＋モデル更新ライン、トレース、ベンチ表
4. **ルール棚卸し** — 置き場所仕分け、仕組み修正キュー、パース警告

規約の正本は `AGENTS.md` を参照してください。
