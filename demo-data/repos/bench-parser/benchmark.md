---
run_id: bench-parser-2026-09-28
project_id: bench-parser
base_sha: 3f9c1a07d2b84e65a1c0f7e92d4b6a8c5e1f0a33
after_sha: 8b2d6e41c9a73f05d1e8b4a6c2f90e7d3a5b1c68
n: 12
pass_before: 6
pass_after: 9
blind: true
model_version: model-a-1.0
---

# パーサ ベンチマーク（デモ用サンプル）

ルール追加前後で、同じ12ケースを盲検で採点した結果です。

| case | before | after | note |
|---|---|---|---|
| empty-input | FAIL | PASS | 空入力の扱いを追加 |
| bom-prefix | FAIL | PASS | BOM を除去 |
| crlf-lines | PASS | PASS | |
| broken-line | FAIL | PASS | 警告に積んで継続 |
| long-line | PASS | PASS | |
| nested-quote | FAIL | FAIL | 未対応 |

- 採点は実行結果のみで行い、実装内容は見ていない。
