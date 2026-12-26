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

横断フィルタ（全プロジェクト横断 / 実務のみ / ベンチのみ / 個別案件）を切り替えると、全タブが `GET /api/dashboard` の再取得で連動します。歯車から `GET/PUT /api/config` で監視パスと文字数上限を編集できます。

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

条件比較用の `condition_run` も同じ CLI で追記できます。

```bash
node scripts/log-run.mjs \
  --project-id bench-parser --wave-id wave-cmp-new --category bench \
  --domain-tag parser --model-version model-a-1.1 --rubric-version v1.0 \
  --blame agent --event-type condition_run \
  --condition-id exp-5-trial --is-baseline false \
  --quality '{"f2p_passed":3,"f2p_total":4,"p2p_passed":18,"p2p_total":20,"diff_branch_coverage":70,"diff_mutation_score":null,"independent_verification":false}' \
  --cost '{"duration_sec":150,"tokens_total":50000,"subagent_count":0}' \
  --hygiene '{"unwanted_files":[],"changed_files_count":3,"warning_count":0}' \
  --compaction-count 0 \
  --treatment '{"activations":[{"kind":"role","name":"reviewer","count":0,"phases":[]}]}' \
  --runs-dir demo-data/repos/bench-parser/runs
```

`--compaction-count <整数>` は `hygiene.compaction_count` に出力します（未指定時はフィールド自体を出さず、0 埋めしません）。`1` 以上は条件比較 UI で自動コンパクション警告になります。

`--report-evidence <json>` は `condition_run` の生データ原本 `report_evidence` を出力します（未指定時はフィールド自体を出さず、0 埋めしません）。`ci_status` / `claimed_ci_status` は `passed | failed | pending | unknown`、`artifacts[]` は `{ name, kind, format, human_readable, has_summary?, url? }`（`kind`: `test_detail | branch_coverage | mutation | summary | other`、`format`: `html | markdown | json | xml | text | other`）です。報告品質の採点ルールは `GET /api/dashboard?report_rubric=report-v1-strict` のようにクエリで切替えでき、JSONL を書き換えずに再評価できます（未知 ID は既定 `report-v1` へフォールバックし `warnings` に記録）。

実ファイルモードでリロードすると、`条件比較` タブの `condition_comparison.groups` に反映されます。未計測フィールドは 0 埋めせず `null`（UI は「未計測」）のまま扱います。

### `hygiene.compaction_count`

`condition_run` の任意フィールドです。自動コンパクション回数を表し、省略または `null` は未計測、値がある場合は `0` 以上の整数のみ許可します。集計は `hygiene.compaction_count ?? compaction_count ?? null` で読み、`>= 1` のとき `hygiene.compaction_warning=true` と UI 警告を出します。

## 構成

| パス | 役割 |
|---|---|
| `AGENTS.md` | リポジトリ規約・公開リポジトリ厳守事項 |
| `src/schema.js` | 共通必須キー・列挙値・イベント検証 |
| `src/parsers/` | JSONL / v0 TSV / v0 Markdown / ワークスペースローダ |
| `src/scoring.js` | 3役×4軸×25点の通信簿（冤罪除外つき） |
| `src/analytics.js` | 素モデル比較・横断集計・候補抽出 |
| `src/comparison.js` | 条件比較（`condition_run`）集計。`reportRubricId` で報告品質を再評価 |
| `src/report-rubric.js` | PR 報告の正確性・可観測性ルーブリック（`report-v1` / `report-v1-strict`） |
| `src/writer.js` | unified diff・文字数ゲート・安全な書き戻し |
| `server.mjs` | ローカル HTTP サーバ＆ API（`?report_rubric=` で再評価） |
| `config.json` | 監視パスと文字数上限 |
| `public/` | Vanilla ESM UI（`index.html` / `styles.css` / `app.js` / `comparison-helpers.js` ほか） |
| `scripts/log-run.mjs` | Wave JSONL 追記 CLI |
| `demo-data/` | 公開安全な初回起動デモデータ |
| `test/` | `node:test` 境界値・公開安全・UI テスト |
| `.github/workflows/ci.yml` | Node 20 で `npm test` |

## 画面（5タブ）

1. **いま見るべき現場** — 成果サマリー、確認レベルバッジ、やりすぎ検知、原因切り分け、TOP3、2ペイン承認（diff プレビュー／1-in 1-out）、事後成績表
2. **3役の通信簿** — 3役×4軸、severity 色分け、冤罪除外ログ
3. **推移と素モデル比較** — インライン SVG 3系列（軸ラベル・目盛りつき）＋モデル更新ライン、トレース、ベンチ表
4. **条件比較** — 同一題材の複数条件を 6 軸横並び比較＋定量 SVG グラフ（品質・コスト倍率・衛生＆処置・報告の正確性・可観測性）。ツールバーの報告評価ルール版セレクタで `?report_rubric=` を切り替え、再実験なしに報告品質を再評価できる。パネル D は正確性・判断材料・Artifact 可読性の 0〜100%（未計測は破線枠内の短線）
5. **ルール棚卸し** — 置き場所仕分け、仕組み修正キュー、パース警告

規約の正本は `AGENTS.md` を参照してください。
