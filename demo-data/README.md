# demo-data

初回起動でそのまま全機能を確認できる、公開安全なサンプルデータです。
案件名・人物・ルール内容はすべて架空で、実在のものとは無関係です。

| パス | 内容 |
|---|---|
| `global-rules.md` | グローバルルール（文字数ゲートの確認用に上限近くまで記載） |
| `repos/demo-web-app/` | 実務案件（`category: work`）。3 Wave の JSONL、v0 の `improvement-log.tsv`（列数不足の行を1つ含む） |
| `repos/bench-parser/` | ベンチ案件（`category: bench`）。3 Wave の JSONL、v0 の `benchmark.md` / `trial-eval.md`。素モデル比較（リフト +33pt） |
| `repos/bench-docs-tool/` | ベンチ案件（`category: bench`）。3 Wave の JSONL、v0 の `benchmark.md` と、フロントマター無しの `trial-eval.md`。素モデル比較（リフト +18pt / +0pt） |

含まれる主な事例:

- 3役（`implementer` / `reviewer` / `verifier`）の `role_metrics`
- `blame` が `pl_brief` / `env` の冤罪除外例（`demo-web-app` の `wave-02`）
- 15点未満の赤警告になる採点入力、虚偽完了（`bench-docs-tool` の `wave-d01`）
- 2案件以上で `missed` / `rework` が再発した教訓（昇格候補）
- `mini_bench` の推移と、モデル更新（`model_updated: true`）
- `verification` の自動テスト／実機確認の組み合わせ

`npm test` の `test/demo-data.test.js` が、これらの内容を検証します。
