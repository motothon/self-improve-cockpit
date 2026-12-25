import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { groupByEventType, parseJsonl, parseJsonlFile } from '../src/parsers/jsonl.js';

const COMMON = {
  ts: '2026-10-05T10:00:00.000Z',
  project_id: 'demo-web-app',
  wave_id: 'wave-01',
  category: 'work',
  domain_tag: 'web-ui',
  model_version: 'model-a-1.0',
  rubric_version: 'v1.0',
  blame: 'agent',
};

const SAMPLES = {
  outcome: { event_type: 'outcome', lesson_id: 'L-1', tag: 'empty-state', outcome: 'prevented', evidence_ref: 'ref', note: 'n' },
  role_metrics: { event_type: 'role_metrics', role: 'implementer', regression_count: 1 },
  ablation: { event_type: 'ablation', rule_id: 'R-1', base_score: 50, with_rule_score: 80, n: 10, trace_sample: 't' },
  mini_bench: { event_type: 'mini_bench', base_pass_rate: 40, hidden_pass_rate: 50, work_pass_rate: 60, model_updated: false, trace_sample: 't' },
  decision: { event_type: 'decision', rule_id: 'R-1', action: 'promote', char_delta: 10, note: 'n' },
  verification: { event_type: 'verification', auto_test: 'PASS', live_check: 'UI済', evidence_ref: 'ref' },
};

const line = (type, patch = {}) => JSON.stringify({ ...COMMON, ...SAMPLES[type], ...patch });

describe('parseJsonl', () => {
  test('6種の event_type をすべて構造化し、出所（ファイル・行）を付与する', () => {
    const text = Object.keys(SAMPLES).map((t) => line(t)).join('\n') + '\n';
    const { records, warnings } = parseJsonl(text, { file: 'a.jsonl' });
    assert.deepEqual(warnings, []);
    assert.deepEqual(records.map((r) => r.event_type), Object.keys(SAMPLES));
    assert.deepEqual(records[2]._source, { file: 'a.jsonl', line: 3 });
    assert.equal(records[0].lesson_id, 'L-1');
    const groups = groupByEventType(records);
    assert.equal(groups.decision.length, 1);
    assert.equal(groups.ablation[0].with_rule_score, 80);
  });

  test('空ファイルは records も warnings も空', () => {
    assert.deepEqual(parseJsonl('', { file: 'e.jsonl' }), { records: [], warnings: [] });
  });

  test('空行（空白のみの行を含む）は無視し、行番号は物理行のまま', () => {
    const text = `\n${line('outcome')}\n   \n\n${line('verification')}\n`;
    const { records, warnings } = parseJsonl(text, { file: 'b.jsonl' });
    assert.equal(warnings.length, 0);
    assert.deepEqual(records.map((r) => r._source.line), [2, 5]);
  });

  test('CRLF 改行でも全行を読める', () => {
    const text = [line('outcome'), line('mini_bench')].join('\r\n') + '\r\n';
    const { records, warnings } = parseJsonl(text);
    assert.equal(records.length, 2);
    assert.equal(warnings.length, 0);
  });

  test('UTF-8 BOM 付きでも先頭行を読める', () => {
    const { records, warnings } = parseJsonl(`\uFEFF${line('outcome')}\n${line('verification')}\n`);
    assert.equal(records.length, 2);
    assert.equal(warnings.length, 0);
  });

  test('壊れた JSON 行が混在しても落ちず、警告に行番号を残して正常行を返す', () => {
    const text = [line('outcome'), '{"ts": "2026-10-05T10:00:00Z", broken', line('verification'), 'not json'].join('\n');
    const { records, warnings } = parseJsonl(text, { file: 'c.jsonl' });
    assert.equal(records.length, 2);
    assert.deepEqual(warnings.map((w) => [w.file, w.line]), [['c.jsonl', 2], ['c.jsonl', 4]]);
    assert.match(warnings[0].message, /JSON/);
  });

  test('JSON オブジェクト以外（配列・数値・null）は警告にする', () => {
    const { records, warnings } = parseJsonl('[1,2]\n42\nnull\n"text"\n');
    assert.equal(records.length, 0);
    assert.equal(warnings.length, 4);
  });

  test('共通必須キーが欠けた行は警告にして読み飛ばす', () => {
    for (const key of ['ts', 'project_id', 'wave_id', 'category', 'domain_tag', 'model_version', 'rubric_version', 'blame', 'event_type']) {
      const obj = { ...COMMON, ...SAMPLES.outcome };
      delete obj[key];
      const { records, warnings } = parseJsonl(JSON.stringify(obj));
      assert.equal(records.length, 0, `${key} 欠損は読み飛ばす`);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0].message, new RegExp(key));
    }
  });

  test('列挙値・形式が不正な行は警告にする（category / blame / event_type / ts）', () => {
    const cases = [
      ['category', 'other'],
      ['blame', 'someone'],
      ['event_type', 'unknown'],
      ['ts', '2026/10/05 10:00'],
      ['ts', '2026-02-30T10:00:00Z'],
    ];
    for (const [key, value] of cases) {
      const { records, warnings } = parseJsonl(line('outcome', { [key]: value }));
      assert.equal(records.length, 0, `${key}=${value}`);
      assert.equal(warnings.length, 1);
    }
  });

  test('event_type ごとの必須キー欠損・不正値を警告にする', () => {
    const bad = [
      line('outcome', { outcome: 'great' }),
      line('outcome', { lesson_id: undefined }),
      line('outcome', { blame: 'env' }),
      line('role_metrics', { role: 'manager' }),
      line('role_metrics', { regression_count: -1 }),
      line('ablation', { n: 0 }),
      line('ablation', { base_score: 'high' }),
      line('mini_bench', { hidden_pass_rate: 120 }),
      line('mini_bench', { model_updated: 'no' }),
      line('verification', { auto_test: 'OK' }),
      line('verification', { live_check: 'done' }),
      line('decision', { action: 'delete' }),
      line('decision', { rule_id: undefined }),
    ];
    const { records, warnings } = parseJsonl(bad.join('\n'));
    assert.equal(records.length, 0);
    assert.equal(warnings.length, bad.length);
  });

  test('blame が agent 以外でも blame_reason があれば outcome を受理する', () => {
    const { records, warnings } = parseJsonl(line('outcome', { blame: 'pl_brief', blame_reason: '依頼文が曖昧' }));
    assert.equal(warnings.length, 0);
    assert.equal(records[0].blame, 'pl_brief');
  });

  test('未知の追加キーは保持する', () => {
    const { records } = parseJsonl(line('outcome', { custom_field: 7 }));
    assert.equal(records[0].custom_field, 7);
  });
});

describe('parseJsonlFile', () => {
  test('存在しないファイルは例外にせず警告にする', () => {
    const { records, warnings } = parseJsonlFile(join(tmpdir(), 'sic-no-such-dir', 'x.jsonl'));
    assert.equal(records.length, 0);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].line, 0);
  });

  test('ファイルを読み込み、file に実パスを入れる', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-jsonl-'));
    const file = join(dir, '2026-10-05_demo-web-app_wave-01.jsonl');
    writeFileSync(file, `${line('outcome')}\n`);
    const { records } = parseJsonlFile(file);
    assert.equal(records.length, 1);
    assert.equal(records[0]._source.file, file);
  });
});
