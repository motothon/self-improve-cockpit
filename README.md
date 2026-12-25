# self-improve-cockpit

エージェント自己改善の可視化コックピット（Self-Improve Cockpit）。
Wave 単位の JSONL ログと v0 互換ファイルを読み込み、通信簿・素モデル比較・ルール棚卸しをローカルで確認します。

## 要件

- Node.js 20+（外部 npm 依存なし）

## コマンド

```bash
npm test                         # node --test
node scripts/log-run.mjs --help  # 1 Wave＝1 JSONL 追記ラッパー
```

## 構成（SIC-2 時点）

| パス | 役割 |
|---|---|
| `AGENTS.md` | リポジトリ規約・公開リポジトリ厳守事項 |
| `src/schema.js` | 共通必須キー・列挙値・イベント検証 |
| `src/parsers/` | JSONL / v0 TSV / v0 Markdown / ワークスペースローダ |
| `src/scoring.js` | 3役×4軸×25点の通信簿（冤罪除外つき） |
| `src/analytics.js` | 素モデル比較・横断集計・候補抽出 |
| `scripts/log-run.mjs` | Wave JSONL 追記 CLI |
| `demo-data/` | 公開安全な初回起動デモデータ |
| `test/` | `node:test` 境界値・公開安全テスト |
| `.github/workflows/ci.yml` | Node 20 で `npm test` |

HTTP サーバ・書き戻し・UI は後続タスク（SIC-3〜SIC-4）で追加します。
規約の正本は `AGENTS.md` を参照してください。
