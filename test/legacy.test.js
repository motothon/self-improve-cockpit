import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { parseLegacyMd, parseLegacyMdFile, extractFirstTable } from '../src/parsers/legacy-md.js';
import { parseLegacyTsv, parseLegacyTsvFile } from '../src/parsers/legacy-tsv.js';

const tsv = (...rows) => rows.map((r) => r.join('\t')).join('\n') + '\n';

describe('parseLegacyTsv', () => {
  test('ヘッダー名（別名・日本語）でマッピングし、欠損列は legacy 等で補完する', () => {
    const text = tsv(
      ['date', 'project', 'lesson', 'tag', 'result', 'evidence', 'note'],
      ['2026-09-07', 'sample-app', 'L-9', 'stale-cache', 'rework', 'ref-1', 'メモ'],
    );
    const { records, warnings } = parseLegacyTsv(text, { file: 'improvement-log.tsv' });
    assert.deepEqual(warnings, []);
    assert.equal(records.length, 1);
    const r = records[0];
    assert.equal(r.ts, '2026-09-07T00:00:00.000Z');
    assert.equal(r.project_id, 'sample-app');
    assert.equal(r.lesson_id, 'L-9');
    assert.equal(r.outcome, 'rework');
    assert.equal(r.event_type, 'outcome');
    assert.equal(r.wave_id, 'legacy');
    assert.equal(r.domain_tag, 'legacy');
    assert.equal(r.model_version, 'legacy');
    assert.equal(r.rubric_version, 'legacy');
    assert.equal(r.blame, 'agent');
    assert.equal(r.category, 'work');
    assert.equal(r.legacy, true);
    assert.deepEqual(r._source, { file: 'improvement-log.tsv', line: 2 });
  });

  test('日本語の結果語を outcome へ正規化し、未知の列は extra に残す', () => {
    const text = tsv(['日付', '教訓', 'タグ', '結果', '担当'], ['2026-01-02', 'L-1', 't', '見逃し', 'x'], ['2026-01-03', 'L-2', 't', '手戻り', 'y']);
    const { records } = parseLegacyTsv(text);
    assert.deepEqual(records.map((r) => r.outcome), ['missed', 'rework']);
    assert.deepEqual(records[0].extra, { 担当: 'x' });
  });

  test('列数不足の行は警告を出しつつ、読める行は補完して取り込む', () => {
    const text = tsv(['date', 'lesson', 'tag', 'outcome', 'evidence', 'note'], ['2026-09-14', 'L-4', 'doc-sync', 'rework']);
    const { records, warnings } = parseLegacyTsv(text, { file: 'f.tsv' });
    assert.equal(records.length, 1);
    assert.equal(records[0].evidence_ref, '');
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].line, 2);
    assert.match(warnings[0].message, /列数/);
  });

  test('列数不足で outcome を読めない行は警告のうえ読み飛ばし、残りは継続する', () => {
    const text = tsv(['date', 'lesson', 'tag', 'outcome'], ['2026-09-14', 'L-4'], ['2026-09-15', 'L-5', 't', 'missed']);
    const { records, warnings } = parseLegacyTsv(text, { file: 'f.tsv' });
    assert.deepEqual(records.map((r) => r.lesson_id), ['L-5']);
    assert.equal(warnings.length, 2);
    assert.ok(warnings.every((w) => w.line === 2));
  });

  test('不正な outcome・日付・blame は警告に記録する', () => {
    const text = tsv(['date', 'lesson', 'tag', 'outcome', 'blame'], ['not-a-date', 'L-1', 't', 'missed', 'agent'], ['2026-01-01', 'L-2', 't', 'great', 'agent'], ['2026-01-01', 'L-3', 't', 'missed', 'martian']);
    const { records, warnings } = parseLegacyTsv(text);
    assert.deepEqual(records.map((r) => r.lesson_id), ['L-1', 'L-3']);
    assert.equal(records[0].ts, null);
    assert.equal(records[1].blame, 'agent');
    assert.equal(warnings.length, 3);
  });

  test('blame が agent 以外なら blame_reason を補う', () => {
    const { records } = parseLegacyTsv(tsv(['lesson', 'outcome', 'blame'], ['L-1', 'rework', 'env']));
    assert.equal(records[0].blame, 'env');
    assert.ok(records[0].blame_reason.length > 0);
  });

  test('CRLF・BOM・空行・コメント行を処理する', () => {
    const text = '\uFEFFdate\tlesson\ttag\toutcome\r\n\r\n# comment\r\n2026-01-01\tL-1\tt\tprevented\r\n';
    const { records, warnings } = parseLegacyTsv(text);
    assert.equal(records.length, 1);
    assert.equal(records[0].outcome, 'prevented');
    assert.equal(records[0].lesson_id, 'L-1');
    assert.deepEqual(warnings, []);
  });

  test('空ファイル・空白のみ・ヘッダーのみは空の結果', () => {
    for (const text of ['', '\n\n', 'date\tlesson\ttag\toutcome\n']) {
      assert.deepEqual(parseLegacyTsv(text), { records: [], warnings: [] });
    }
  });

  test('ヘッダーが認識できないファイルは警告のみで空の結果', () => {
    const { records, warnings } = parseLegacyTsv('foo\tbar\n1\t2\n', { file: 'x.tsv' });
    assert.equal(records.length, 0);
    assert.equal(warnings.length, 1);
  });

  test('projectIdHint を project 列が無い場合の補完に使う', () => {
    const { records } = parseLegacyTsv(tsv(['lesson', 'outcome'], ['L-1', 'missed']), { projectIdHint: 'sample-repo' });
    assert.equal(records[0].project_id, 'sample-repo');
  });

  test('ファイル読込: 内容を変更せず、存在しなければ警告にする', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-tsv-'));
    const file = join(dir, 'improvement-log.tsv');
    const body = tsv(['lesson', 'outcome'], ['L-1', 'missed']);
    writeFileSync(file, body);
    const before = statSync(file).mtimeMs;
    const { records } = parseLegacyTsvFile(file);
    assert.equal(records.length, 1);
    assert.equal(readFileSync(file, 'utf8'), body);
    assert.equal(statSync(file).mtimeMs, before);
    const missing = parseLegacyTsvFile(join(dir, 'nope.tsv'));
    assert.equal(missing.records.length, 0);
    assert.equal(missing.warnings.length, 1);
  });
});

const FRONT = `---
run_id: run-1
repo: sample-repo
base_sha: abc123
after_sha: def456
n: 10
pass_before: 4
pass_after: 7
blind: true
model_version: model-a-1.0
---

# タイトル

| case | before | after |
|---|---|---|
| a | FAIL | PASS |
| b | PASS | PASS |

| second | table |
|---|---|
| x | y |
`;

describe('parseLegacyMd', () => {
  test('YAML フロントマターと最初のテーブルを抽出する（repo は project_id として扱う）', () => {
    const { benchmarks, warnings } = parseLegacyMd(FRONT, { file: 'benchmark.md' });
    assert.deepEqual(warnings, []);
    const b = benchmarks[0];
    assert.equal(b.kind, 'benchmark');
    assert.equal(b.run_id, 'run-1');
    assert.equal(b.project_id, 'sample-repo');
    assert.equal(b.base_sha, 'abc123');
    assert.equal(b.n, 10);
    assert.equal(b.pass_before, 4);
    assert.equal(b.pass_after, 7);
    assert.equal(b.blind, true);
    assert.equal(b.fallback, false);
    assert.deepEqual(b.table.headers, ['case', 'before', 'after']);
    assert.equal(b.table.rows.length, 2);
    assert.deepEqual(b.table.rows[0], { case: 'a', before: 'FAIL', after: 'PASS' });
  });

  test('trial-eval.md は kind が trial-eval になる', () => {
    assert.equal(parseLegacyMd(FRONT, { file: 'dir/trial-eval.md' }).benchmarks[0].kind, 'trial-eval');
  });

  test('フロントマター無しは本文からフォールバック抽出し、警告を残す', () => {
    const text = `# 評価

- run_id: r-9
- project: sample-repo
- n: 6
- **pass_before**: 3
- pass_after: 5

| t | r |
|---|---|
| 1 | PASS |
`;
    const { benchmarks, warnings } = parseLegacyMd(text, { file: 'trial-eval.md' });
    const b = benchmarks[0];
    assert.equal(b.fallback, true);
    assert.equal(b.run_id, 'r-9');
    assert.equal(b.project_id, 'sample-repo');
    assert.equal(b.n, 6);
    assert.equal(b.pass_before, 3);
    assert.equal(b.pass_after, 5);
    assert.equal(b.front_matter, null);
    assert.equal(b.table.rows.length, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /フロントマター/);
  });

  test('フロントマター無し・抽出対象も無い場合でも例外にならず、警告と projectIdHint を使う', () => {
    const { benchmarks, warnings } = parseLegacyMd('ただのメモ\n', { file: 'benchmark.md', projectIdHint: 'sample-repo' });
    assert.equal(benchmarks[0].project_id, 'sample-repo');
    assert.equal(benchmarks[0].run_id, null);
    assert.equal(benchmarks[0].table, null);
    assert.equal(warnings.length, 2);
  });

  test('終端の無いフロントマターはフォールバックに回して警告する', () => {
    const { benchmarks, warnings } = parseLegacyMd('---\nrun_id: r-1\nn: 3\n\n| a |\n|---|\n| 1 |\n', { file: 'benchmark.md' });
    assert.equal(benchmarks[0].fallback, true);
    assert.ok(warnings.some((w) => /終端/.test(w.message)));
  });

  test('CRLF・BOM 付きでもフロントマターとテーブルを読める', () => {
    const text = `\uFEFF${FRONT}`.replace(/\n/g, '\r\n');
    const { benchmarks, warnings } = parseLegacyMd(text, { file: 'benchmark.md' });
    assert.deepEqual(warnings, []);
    assert.equal(benchmarks[0].run_id, 'run-1');
    assert.equal(benchmarks[0].table.rows.length, 2);
  });

  test('空ファイルは例外にならず警告のみ', () => {
    const { benchmarks, warnings } = parseLegacyMd('', { file: 'benchmark.md' });
    assert.equal(benchmarks.length, 1);
    assert.ok(warnings.length >= 1);
  });

  test('テーブルが無いと警告する', () => {
    const { benchmarks, warnings } = parseLegacyMd('---\nrun_id: r\nn: 1\n---\n本文のみ\n', { file: 'benchmark.md' });
    assert.equal(benchmarks[0].table, null);
    assert.ok(warnings.some((w) => /テーブル/.test(w.message)));
  });

  test('コードフェンス内のテーブルは無視し、エスケープされたパイプを扱う', () => {
    const lines = ['```', '| fake | t |', '|---|---|', '| 1 | 2 |', '```', '', '| a | b |', '|:--|--:|', '| x \\| y | z |'];
    const table = extractFirstTable(lines);
    assert.deepEqual(table.headers, ['a', 'b']);
    assert.equal(table.rows[0].a, 'x | y');
  });

  test('フロントマターの数値文字列は数値化し、解釈できない行は警告する', () => {
    const { benchmarks, warnings } = parseLegacyMd('---\nrun_id: "r-1"\nn: 12\nnot a pair\n---\n', { file: 'benchmark.md' });
    assert.equal(benchmarks[0].run_id, 'r-1');
    assert.equal(benchmarks[0].n, 12);
    assert.ok(warnings.some((w) => w.line === 4));
  });

  test('ファイル読込: 存在しなければ警告にする', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-md-'));
    const missing = parseLegacyMdFile(join(dir, 'benchmark.md'));
    assert.equal(missing.benchmarks.length, 0);
    assert.equal(missing.warnings.length, 1);
    const file = join(dir, 'benchmark.md');
    writeFileSync(file, FRONT);
    assert.equal(parseLegacyMdFile(file).benchmarks[0].run_id, 'run-1');
    assert.equal(readFileSync(file, 'utf8'), FRONT);
  });
});
