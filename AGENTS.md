# AGENTS.md

self-improve-cockpit（エージェント自己改善の可視化コックピット）のリポジトリ規約です。

## 公開リポジトリ厳守事項（Public Repo Rule）

このリポジトリは **Public** です。次のものを、コード・デモデータ・テスト・ドキュメント・コミット・PR 本文のどこにも含めないでください。

- 実在の社名、私用案件名、個人名、内部 ID
- 個人のローカル絶対パス（ホームディレクトリ配下のパスなど）
- 秘密情報（トークン、API キー、パスワード、秘密鍵、認証情報つき URL）

デモデータの案件名は `demo-web-app`・`bench-parser`・`bench-docs-tool` のような汎用的な架空名だけを使います。
`test/public-safety.test.js` が機械的に検査しますが、検査を通るだけで安心せず、追加したファイルを自分でも見直してください。

## ランタイムと依存

- Node.js 20 以上の標準機能のみを使います。**外部 npm パッケージは追加しません**（`dependencies` / `devDependencies` は空のまま）。
- `package.json` は `"type": "module"`（ESM）。テストランナーは `node:test`。
- 必要になって依存や例外が避けられない場合は、実装を止めて理由をリードへ共有します。

## コマンド

```bash
npm test                      # node --test（全テスト）
node --test test/jsonl.test.js  # 単一ファイルだけ実行
node server.mjs               # ローカル HTTP サーバ（既定 127.0.0.1:4173）
node scripts/log-run.mjs --help # Wave JSONL 追記ラッパーのヘルプ
```

## ディレクトリ構成

- `src/schema.js`: 共通必須キー・列挙値・イベント検証（パーサと CLI で共有）
- `src/parsers/`: `jsonl.js`（1 Wave＝1 JSONL）、`legacy-tsv.js`（v0 `improvement-log.tsv`）、`legacy-md.js`（v0 `benchmark.md` / `trial-eval.md`）、`workspace.js`（横断ローダ）
- `src/scoring.js`: 3役×4軸×25点の通信簿採点（`blame` 冤罪除外つき・純粋関数）
- `src/analytics.js`: ダッシュボード集計（素モデル比較・リフト値・横断フィルタ・候補抽出・純粋関数）
- `src/comparison.js`: 条件比較（`condition_run`）の集計エンジン（純粋関数、`buildDashboardData().condition_comparison`）。`reportRubricId` で報告品質を再評価
- `src/report-rubric.js`: PR 報告の正確性・可観測性ルーブリック（`report-v1` / `report-v1-strict`、純粋関数）
- `src/writer.js`: unified diff・1-in 1-out 文字数ゲート・許可パス内の安全な書き戻し＋ decision ログ
- `server.mjs`: ローカル HTTP サーバ＆ API（既定 `127.0.0.1:4173`、`PORT` で上書き可）
- `config.json`: `global_rules_path` / `repo_paths` / `char_limit`
- `public/`: 静的ファイル（5タブ UI。条件比較は `comparison-helpers.js`）
- `src/run-log.js` / `scripts/log-run.mjs`: 1行追記ラッパー CLI
- `demo-data/`: 公開安全なデモデータ（`demo-data/README.md` 参照）
- `test/`: `node:test` のテスト

## データ規約

- 正本は `runs/YYYY-MM-DD_<project_id>_<wave_id>.jsonl`（1 Wave＝1 ファイル、1行1 JSON オブジェクト、UTF-8、末尾 LF）。
- 共通必須キー: `ts`（ISO-8601）, `project_id`, `wave_id`, `category`（`work` | `bench`）, `domain_tag`, `model_version`, `rubric_version`, `blame`（`agent` | `pl_brief` | `env`）, `event_type`。
- `event_type` は `outcome` / `role_metrics` / `ablation` / `mini_bench` / `decision` / `verification` / `condition_run` の7種。種別ごとの必須キーは `src/schema.js` の `validateEvent` が正本。
- `condition_run` は同一題材の条件比較用。必須は共通キー＋`condition_id`。`quality` / `cost` / `hygiene` / `treatment` / `report_evidence` は省略・`null` 可（未計測は 0 埋めしない）。
- `report_evidence` は PR 報告の生データ原本（任意オブジェクト）。内部フィールド（`pr_url` / `pr_body` / `pr_comments` / `claimed_tests` / `actual_tests_passed` / `actual_tests_failed` / `claimed_test_count_only` / `ci_status` / `claimed_ci_status` / `artifacts`）はすべて省略・`null` 可。値があるときだけ型・列挙を検証する。`ci_status` / `claimed_ci_status` は `passed | failed | pending | unknown`。`artifacts[]` は `{ name, kind, format, human_readable, has_summary?, url? }`（`kind`: `test_detail | branch_coverage | mutation | summary | other`、`format`: `html | markdown | json | xml | text | other`）。評価は `src/report-rubric.js` のルール版（既定 `report-v1`）で行い、JSONL を書き換えずに再集計できる。未知の `report_rubric` は既定へフォールバックし `warnings` に記録する。
- `hygiene.compaction_count`（およびトップレベル `compaction_count`）は任意。省略/`null`＝未計測、値がある場合は 0 以上の整数のみ。`>= 1` は自動コンパクション警告対象。
- `role_metrics` の採点入力フィールド名:
  - `implementer`: `regression_count`, `extra_rounds`, `out_of_scope_edits`, `leftover_artifacts`, `timebox_overruns`, `excess_exploration`, `missing_handoff_steps`
  - `reviewer`: `total_findings`, `accepted_findings`, `missed_must`, `missed_should`, `downgraded_must`, `ungrounded_claims`, `verbose_outputs`, `duplicate_findings`
  - `verifier`: `escaped_bugs`, `false_rejections`, `realism`（`real_ui` | `real_api` | `mock` | `none`、または 0..25 の数値）, `minutes_spent`, `rare_case_runaways`, `false_completion`（boolean）, `guessed_claims`
- 省略された採点入力は 0（`false_completion` は `false`）として扱う。
- パーサは例外で全体を止めず、`warnings: [{ file, line, message }]` に積んで残りを返す。`line` が `0` のものはファイル単位の警告。
- v0 互換ファイル（`improvement-log.tsv` / `benchmark.md` / `trial-eval.md`）は **読み取り専用**。既存ファイルを書き換えない。
- ルールの文字数は、BOM を除き改行を LF に正規化した Unicode コードポイント数（`countChars`）で数える。

## コーディング規約

- 追加・変更したファイルの末尾は必ず LF 改行で終える（`test/public-safety.test.js` が検査）。
- コメントは、コードから読み取れない意図・制約・トレードオフだけを書く。処理の説明を重ねない。
- テストは境界値（空ファイル・CRLF・BOM・壊れた行・列不足・存在しないパス・パストラバーサル）を含める。テストを緩めて通すことはしない。
- PR は必ずドラフトで作成し、マージしない。PR 本文には「何をなぜ変えたか」「確認方法」「変異の自己チェック表」を書く。
