import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server.mjs';
import { buildDashboardData } from '../src/analytics.js';
import { buildConditionComparison, safeRatio, trustFromQuality } from '../src/comparison.js';
import { parseJsonlFile } from '../src/parsers/jsonl.js';
import { loadDemoWorkspace } from '../src/parsers/workspace.js';
import { runLogCommand } from '../src/run-log.js';
import { validateEvent } from '../src/schema.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function baseCondition(overrides = {}) {
  return {
    ts: '2026-12-20T09:00:00.000Z',
    project_id: 'bench-parser',
    wave_id: 'wave-cmp',
    category: 'bench',
    domain_tag: 'parser',
    model_version: 'model-a-1.1',
    rubric_version: 'v1.0',
    blame: 'agent',
    event_type: 'condition_run',
    condition_id: 'exp-1-base',
    benchmark_id: 'bench-parser',
    ...overrides,
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

async function listenApp() {
  const app = createServer({ rootDir: ROOT });
  const addr = await app.listen(0, '127.0.0.1');
  const port = typeof addr === 'object' && addr ? addr.port : addr;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => app.close(),
  };
}

describe('trust_level 境界', () => {
  test('全 null → unmeasured', () => {
    assert.deepEqual(trustFromQuality(null, null, null), {
      trust_level: 'unmeasured',
      trust_label: '未計測',
    });
  });

  test('independent + coverage 80 + mutation 80 → high', () => {
    assert.equal(trustFromQuality(80, 80, true).trust_level, 'high');
  });

  test('coverage 79 または mutation 79 では high にならない', () => {
    assert.notEqual(trustFromQuality(79, 80, true).trust_level, 'high');
    assert.notEqual(trustFromQuality(80, 79, true).trust_level, 'high');
    assert.equal(trustFromQuality(79, 80, true).trust_level, 'medium');
    assert.equal(trustFromQuality(80, 79, true).trust_level, 'medium');
  });

  test('coverage 60 / 59 の medium / low 境目', () => {
    assert.equal(trustFromQuality(60, null, false).trust_level, 'medium');
    assert.equal(trustFromQuality(59, null, false).trust_level, 'low');
    assert.equal(trustFromQuality(null, 60, false).trust_level, 'medium');
    assert.equal(trustFromQuality(null, 59, false).trust_level, 'low');
  });
});

describe('コスト倍率境界', () => {
  test('ベース 0 / null、現在値 null は null（Infinity/NaN にしない）', () => {
    assert.equal(safeRatio(10, 0), null);
    assert.equal(safeRatio(10, null), null);
    assert.equal(safeRatio(null, 10), null);
    assert.equal(safeRatio(null, 0), null);
    assert.equal(safeRatio(Number.NaN, 10), null);
    assert.equal(safeRatio(10, Number.NaN), null);
    assert.equal(safeRatio(Number.POSITIVE_INFINITY, 10), null);
  });

  test('正常時は小数2桁に丸める', () => {
    assert.equal(safeRatio(150, 100), 1.5);
    assert.equal(safeRatio(100, 300), 0.33);
  });

  test('buildConditionComparison でもコスト倍率が安全に null になる', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        cost: { duration_sec: 0, tokens_total: null, subagent_count: 0 },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-2-current',
        cost: { duration_sec: 120, tokens_total: 1000, subagent_count: null },
      }),
    ]);
    const curr = data.groups[0].conditions.find((c) => c.condition_id === 'exp-2-current');
    assert.equal(curr.cost.ratio_vs_base.duration, null);
    assert.equal(curr.cost.ratio_vs_base.tokens, null);
    assert.equal(curr.cost.ratio_vs_base.subagents, null);
    assert.equal(curr.diff_vs_base.duration_ratio, null);
    assert.equal(curr.diff_vs_base.tokens_ratio, null);
  });
});

describe('ベースライン選定', () => {
  test('明示 is_baseline: true を優先する', () => {
    const data = buildConditionComparison([
      baseCondition({ condition_id: 'exp-named-base', preset: 'base' }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-flagged',
        is_baseline: true,
      }),
    ]);
    assert.equal(data.groups[0].baseline_condition_id, 'exp-flagged');
  });

  test('無ければ base / *-base 一致を選ぶ', () => {
    const data = buildConditionComparison([
      baseCondition({ condition_id: 'exp-2-current', preset: 'current' }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-1-base',
        preset: 'other',
      }),
    ]);
    assert.equal(data.groups[0].baseline_condition_id, 'exp-1-base');
  });

  test('ベース無しは baseline_condition_id null・差分 null・verdict unmeasured', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-a',
        preset: 'alpha',
        quality: { pass_rate: 80, diff_branch_coverage: 70 },
        cost: { duration_sec: 10, tokens_total: 100 },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-b',
        preset: 'beta',
        quality: { pass_rate: 90, diff_branch_coverage: 90 },
        cost: { duration_sec: 20, tokens_total: 200 },
      }),
    ]);
    assert.equal(data.groups[0].baseline_condition_id, null);
    for (const c of data.groups[0].conditions) {
      assert.equal(c.diff_vs_base.verdict, 'unmeasured');
      assert.equal(c.diff_vs_base.pass_rate_delta, null);
      assert.equal(c.diff_vs_base.duration_ratio, null);
      assert.equal(c.cost.ratio_vs_base.duration, null);
    }
  });
});

describe('delta 丸めと pass_rate 未計測', () => {
  test('pass_rate_delta は浮動小数点誤差を小数2桁に丸める（100 - 95.8 === 4.2）', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { pass_rate: 95.8 },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-2-current',
        quality: { pass_rate: 100 },
      }),
    ]);
    const curr = data.groups[0].conditions.find((c) => c.condition_id === 'exp-2-current');
    assert.equal(curr.diff_vs_base.pass_rate_delta, 4.2);
    assert.ok(curr.diff_vs_base.summary_points.includes('合格率 +4.2pt'));
    assert.equal(
      curr.diff_vs_base.summary_points.some((p) => p.includes('4.200000000000003')),
      false,
    );
  });

  test('f2p_passed / p2p_passed が未計測なら pass_rate は null（0 埋めしない）', () => {
    const onlyTotal = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { f2p_total: 4, f2p_passed: null },
      }),
    ]);
    assert.equal(onlyTotal.groups[0].conditions[0].quality.pass_rate, null);

    const missingP2pPassed = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { f2p_passed: 4, f2p_total: 4, p2p_total: 20, p2p_passed: null },
      }),
    ]);
    assert.equal(missingP2pPassed.groups[0].conditions[0].quality.pass_rate, null);
  });
});

describe('未計測保持と未発火抽出', () => {
  test('cost / quality.diff_mutation_score 省略時は 0 ではなく null', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { f2p_passed: 1, f2p_total: 1 },
      }),
    ]);
    const row = data.groups[0].conditions[0];
    assert.equal(row.quality.diff_mutation_score, null);
    assert.equal(row.quality.diff_branch_coverage, null);
    assert.equal(row.cost.duration_sec, null);
    assert.equal(row.cost.tokens_total, null);
    assert.equal(row.cost.subagent_count, null);
    assert.equal(row.diff_vs_base.diff_mutation_score_delta, null);
  });

  test('count: 0 は unfired_names、count: 1 は fired_count', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        treatment: {
          activations: [
            { kind: 'role', name: 'reviewer', count: 0 },
            { kind: 'skill', name: 'boundary-check', count: 1 },
            { kind: 'skill', name: 'doc-sync', count: 0 },
          ],
        },
      }),
    ]);
    const treatment = data.groups[0].conditions[0].treatment;
    assert.equal(treatment.fired_count, 1);
    assert.equal(treatment.unfired_count, 2);
    assert.deepEqual(treatment.unfired_names, ['reviewer', 'doc-sync']);
  });

  test('入力配列をミューテートせず、同一 condition_id は最新 ts を採用', () => {
    const records = deepFreeze([
      baseCondition({
        ts: '2026-12-20T09:00:00.000Z',
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { pass_rate: 50 },
      }),
      baseCondition({
        ts: '2026-12-20T11:00:00.000Z',
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { pass_rate: 90 },
      }),
    ]);
    const data = buildConditionComparison(records);
    assert.equal(data.groups[0].conditions.length, 1);
    assert.equal(data.groups[0].conditions[0].quality.pass_rate, 90);
    assert.equal(records.length, 2);
  });
});

describe('verdict 分岐', () => {
  function comparePair(currQuality, currHygiene = {}) {
    return buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: {
          pass_rate: 80,
          diff_branch_coverage: 70,
          diff_mutation_score: 70,
          f2p_passed: 3,
          f2p_total: 4,
        },
        hygiene: { unwanted_files_count: 1, warning_count: 1 },
        cost: { duration_sec: 100, tokens_total: 1000, subagent_count: 1 },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-2-current',
        quality: currQuality,
        hygiene: currHygiene,
        cost: { duration_sec: 120, tokens_total: 1100, subagent_count: 1 },
      }),
    ]).groups[0];
  }

  test('baseline / improved / regressed / mixed / neutral / unmeasured', () => {
    const baseGroup = comparePair({
      pass_rate: 80,
      diff_branch_coverage: 70,
      diff_mutation_score: 70,
    }, { unwanted_files_count: 1, warning_count: 1 });
    assert.equal(baseGroup.conditions[0].diff_vs_base.verdict, 'baseline');

    assert.equal(
      comparePair({
        pass_rate: 90,
        diff_branch_coverage: 80,
        diff_mutation_score: 80,
      }, { unwanted_files_count: 0, warning_count: 0 }).conditions[1].diff_vs_base.verdict,
      'improved',
    );

    assert.equal(
      comparePair({
        pass_rate: 70,
        diff_branch_coverage: 60,
        diff_mutation_score: 60,
      }, { unwanted_files_count: 2, warning_count: 2 }).conditions[1].diff_vs_base.verdict,
      'regressed',
    );

    assert.equal(
      comparePair({
        pass_rate: 90,
        diff_branch_coverage: 70,
        diff_mutation_score: 70,
      }, { unwanted_files_count: 3, warning_count: 1 }).conditions[1].diff_vs_base.verdict,
      'mixed',
    );

    assert.equal(
      comparePair({
        pass_rate: 80,
        diff_branch_coverage: 70,
        diff_mutation_score: 70,
      }, { unwanted_files_count: 1, warning_count: 1 }).conditions[1].diff_vs_base.verdict,
      'neutral',
    );

    assert.equal(
      comparePair({}, {}).conditions[1].diff_vs_base.verdict,
      'unmeasured',
    );
  });
});

describe('スキーマ検証異常系（condition_run）', () => {
  test('f2p_passed > f2p_total / 範囲外 / 負の duration / 不正 kind を拒否', () => {
    const cases = [
      baseCondition({ quality: { f2p_passed: 5, f2p_total: 4 } }),
      baseCondition({ quality: { diff_mutation_score: 101 } }),
      baseCondition({ quality: { diff_mutation_score: -1 } }),
      baseCondition({ cost: { duration_sec: -1 } }),
      baseCondition({
        treatment: { activations: [{ kind: 'invalid', name: 'x', count: 0 }] },
      }),
    ];
    for (const event of cases) {
      const errors = validateEvent(event);
      assert.ok(errors.length > 0, JSON.stringify(event));
    }
  });

  test('正常な condition_run と既存 event_type は通る', () => {
    assert.deepEqual(
      validateEvent(
        baseCondition({
          quality: { f2p_passed: 1, f2p_total: 1, independent_verification: true },
          cost: { duration_sec: 1 },
          treatment: { activations: [{ kind: 'skill', name: 'boundary-check', count: 0 }] },
        }),
      ),
      [],
    );
    assert.deepEqual(
      validateEvent({
        ...baseCondition({
          event_type: 'verification',
          auto_test: 'PASS',
          live_check: 'API済',
        }),
        condition_id: undefined,
      }),
      [],
    );
  });

  test('compaction_count は省略/null/0 以上整数を受理し、負数・小数・文字列・真偽値を拒否', () => {
    assert.deepEqual(validateEvent(baseCondition({})), []);
    assert.deepEqual(validateEvent(baseCondition({ hygiene: { compaction_count: null } })), []);
    assert.deepEqual(validateEvent(baseCondition({ hygiene: { compaction_count: 0 } })), []);
    assert.deepEqual(validateEvent(baseCondition({ hygiene: { compaction_count: 1 } })), []);
    assert.deepEqual(validateEvent(baseCondition({ hygiene: { compaction_count: 2 } })), []);
    assert.deepEqual(validateEvent(baseCondition({ compaction_count: 0 })), []);
    assert.deepEqual(validateEvent(baseCondition({ compaction_count: null })), []);

    for (const bad of [-1, 1.5, '2', true, false]) {
      assert.ok(
        validateEvent(baseCondition({ hygiene: { compaction_count: bad } })).length > 0,
        `hygiene bad=${JSON.stringify(bad)}`,
      );
      assert.ok(
        validateEvent(baseCondition({ compaction_count: bad })).length > 0,
        `top-level bad=${JSON.stringify(bad)}`,
      );
    }
  });
});

describe('compaction_count 集計・差分・verdict', () => {
  test('未指定/null/0/1/2・top-level fallback・warning・delta・verdict', () => {
    const group = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        hygiene: { compaction_count: 0, unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-2-current',
        hygiene: { compaction_count: 2, unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
      baseCondition({
        ts: '2026-12-20T11:00:00.000Z',
        condition_id: 'exp-3-architect',
        hygiene: { compaction_count: 0, unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
      baseCondition({
        ts: '2026-12-20T12:00:00.000Z',
        condition_id: 'exp-4-unmeasured-sample',
        hygiene: { unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
      baseCondition({
        ts: '2026-12-20T13:00:00.000Z',
        condition_id: 'exp-5-toplevel',
        compaction_count: 1,
        hygiene: { unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
    ]).groups[0];

    const byId = Object.fromEntries(group.conditions.map((c) => [c.condition_id, c]));
    assert.equal(byId['exp-1-base'].hygiene.compaction_count, 0);
    assert.equal(byId['exp-1-base'].hygiene.compaction_warning, false);
    assert.equal(byId['exp-2-current'].hygiene.compaction_count, 2);
    assert.equal(byId['exp-2-current'].hygiene.compaction_warning, true);
    assert.equal(byId['exp-3-architect'].hygiene.compaction_count, 0);
    assert.equal(byId['exp-3-architect'].hygiene.compaction_warning, false);
    assert.equal(byId['exp-4-unmeasured-sample'].hygiene.compaction_count, null);
    assert.equal(byId['exp-4-unmeasured-sample'].hygiene.compaction_warning, false);
    assert.equal(byId['exp-5-toplevel'].hygiene.compaction_count, 1);
    assert.equal(byId['exp-5-toplevel'].hygiene.compaction_warning, true);

    assert.equal(byId['exp-2-current'].diff_vs_base.compaction_delta, 2);
    assert.equal(byId['exp-2-current'].diff_vs_base.verdict, 'regressed');
    assert.ok(
      byId['exp-2-current'].diff_vs_base.summary_points.some((p) =>
        /自動コンパクション/.test(p),
      ),
    );

    assert.equal(byId['exp-3-architect'].diff_vs_base.compaction_delta, 0);
    assert.equal(byId['exp-4-unmeasured-sample'].diff_vs_base.compaction_delta, null);

    const improved = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        hygiene: { compaction_count: 2, unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-2-current',
        hygiene: { compaction_count: 0, unwanted_files_count: 0, warning_count: 0 },
        quality: { pass_rate: 80, diff_branch_coverage: 70, diff_mutation_score: 70 },
      }),
    ]).groups[0].conditions[1];
    assert.equal(improved.diff_vs_base.compaction_delta, -2);
    assert.equal(improved.diff_vs_base.verdict, 'improved');

    const nullHygiene = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        hygiene: { compaction_count: null },
      }),
      baseCondition({
        ts: '2026-12-20T10:00:00.000Z',
        condition_id: 'exp-2-current',
        hygiene: { compaction_count: null },
      }),
    ]).groups[0];
    assert.equal(nullHygiene.conditions[0].hygiene.compaction_count, null);
    assert.equal(nullHygiene.conditions[1].diff_vs_base.compaction_delta, null);
  });

  test('hygiene.compaction_count がトップレベルより優先される', () => {
    const row = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        compaction_count: 9,
        hygiene: { compaction_count: 1 },
      }),
    ]).groups[0].conditions[0];
    assert.equal(row.hygiene.compaction_count, 1);
    assert.equal(row.hygiene.compaction_warning, true);
  });
});

describe('buildDashboardData / demo / CLI 統合', () => {
  test('空データでも condition_comparison.groups を持つ', () => {
    const data = buildDashboardData({ records: [], rules: [], benchmarks: [], warnings: [] });
    assert.ok(data.condition_comparison);
    assert.deepEqual(data.condition_comparison.groups, []);
  });

  test('デモデータに 4 条件が含まれ、trust / hygiene / 未計測を網羅する', () => {
    const ws = loadDemoWorkspace();
    const data = buildDashboardData(ws);
    const group = data.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
    assert.ok(group);
    const ids = group.conditions.map((c) => c.condition_id).sort();
    assert.deepEqual(ids, [
      'exp-1-base',
      'exp-2-current',
      'exp-3-architect',
      'exp-4-unmeasured-sample',
    ].sort());
    assert.equal(group.baseline_condition_id, 'exp-1-base');

    const byId = Object.fromEntries(group.conditions.map((c) => [c.condition_id, c]));
    assert.equal(byId['exp-1-base'].is_baseline, true);
    assert.equal(byId['exp-2-current'].quality.pass_rate, 100);
    assert.equal(byId['exp-2-current'].quality.trust_level, 'low');
    assert.equal(byId['exp-3-architect'].quality.trust_level, 'high');
    assert.ok(byId['exp-3-architect'].hygiene.unwanted_files.includes('build/cache.tmp'));
    assert.ok(byId['exp-3-architect'].treatment.unfired_names.includes('doc-sync'));
    assert.equal(byId['exp-4-unmeasured-sample'].quality.diff_branch_coverage, null);
    assert.equal(byId['exp-4-unmeasured-sample'].quality.diff_mutation_score, null);
    assert.equal(byId['exp-4-unmeasured-sample'].cost.tokens_total, null);
    assert.equal(byId['exp-1-base'].hygiene.compaction_count, 0);
    assert.equal(byId['exp-2-current'].hygiene.compaction_count, 2);
    assert.equal(byId['exp-2-current'].hygiene.compaction_warning, true);
    assert.equal(byId['exp-3-architect'].hygiene.compaction_count, 0);
    assert.equal(byId['exp-4-unmeasured-sample'].hygiene.compaction_count, null);
    assert.equal(byId['exp-4-unmeasured-sample'].hygiene.compaction_warning, false);
  });

  test('scripts/log-run で condition_run を追記し parseJsonlFile が警告 0 件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cmp-log-'));
    const event = baseCondition({
      ts: '2026-12-21T08:00:00.000Z',
      wave_id: 'wave-cli',
      condition_id: 'exp-cli-base',
      is_baseline: true,
      quality: { f2p_passed: 1, f2p_total: 1, diff_branch_coverage: 80, diff_mutation_score: 80, independent_verification: true },
      cost: { duration_sec: 30, tokens_total: 1000 },
      hygiene: { unwanted_files: [] },
      treatment: { activations: [{ kind: 'role', name: 'reviewer', count: 0 }] },
    });
    const result = runLogCommand(['--json', JSON.stringify(event), '--runs-dir', join(dir, 'runs')], {
      cwd: dir,
    });
    assert.match(result.lines[0], /追記/);
    const path = join(dir, 'runs', '2026-12-21_bench-parser_wave-cli.jsonl');
    const parsed = parseJsonlFile(path);
    assert.equal(parsed.warnings.length, 0);
    assert.equal(parsed.records.length, 1);
    assert.equal(parsed.records[0].event_type, 'condition_run');
    assert.equal(parsed.records[0].condition_id, 'exp-cli-base');
    assert.ok(readFileSync(path, 'utf8').endsWith('\n'));
  });

  test('scripts/log-run の CLI フラグ経路で condition_run を追記できる', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cmp-flags-'));
    const result = runLogCommand(
      [
        '--runs-dir',
        join(dir, 'runs'),
        '--ts',
        '2026-12-21T09:00:00.000Z',
        '--project-id',
        'bench-parser',
        '--wave-id',
        'wave-cli-flags',
        '--category',
        'bench',
        '--domain-tag',
        'parser',
        '--model-version',
        'model-a-1.1',
        '--rubric-version',
        'v1.0',
        '--blame',
        'agent',
        '--event-type',
        'condition_run',
        '--condition-id',
        'exp-cli-flags',
        '--is-baseline',
        'true',
        '--quality',
        '{"f2p_passed":2,"f2p_total":2,"diff_branch_coverage":80,"diff_mutation_score":80,"independent_verification":true}',
        '--cost',
        '{"duration_sec":40,"tokens_total":1200}',
        '--compaction-count',
        '2',
        '--treatment',
        '{"activations":[{"kind":"skill","name":"boundary-check","count":0}]}',
      ],
      { cwd: dir },
    );
    assert.match(result.lines[0], /追記/);
    const path = join(dir, 'runs', '2026-12-21_bench-parser_wave-cli-flags.jsonl');
    const parsed = parseJsonlFile(path);
    assert.equal(parsed.warnings.length, 0);
    assert.equal(parsed.records.length, 1);
    assert.equal(parsed.records[0].condition_id, 'exp-cli-flags');
    assert.equal(parsed.records[0].is_baseline, true);
    assert.deepEqual(parsed.records[0].quality.f2p_passed, 2);
    assert.equal(parsed.records[0].hygiene.compaction_count, 2);
    assert.equal(parsed.records[0].compaction_count, undefined);
  });

  test('非オブジェクト hygiene ＋ compaction_count は拒否され書き込まない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cmp-bad-hygiene-'));
    assert.throws(
      () =>
        runLogCommand(
          [
            '--runs-dir',
            join(dir, 'runs'),
            '--ts',
            '2026-12-21T11:00:00.000Z',
            '--project-id',
            'bench-parser',
            '--wave-id',
            'wave-cli-bad-hygiene',
            '--category',
            'bench',
            '--domain-tag',
            'parser',
            '--model-version',
            'model-a-1.1',
            '--rubric-version',
            'v1.0',
            '--blame',
            'agent',
            '--event-type',
            'condition_run',
            '--condition-id',
            'exp-cli-bad-hygiene',
            '--hygiene',
            '[]',
            '--compaction-count',
            '0',
          ],
          { cwd: dir },
        ),
      (err) => {
        assert.match(String(err.message), /hygiene/);
        return true;
      },
    );
    assert.throws(
      () =>
        runLogCommand(
          [
            '--json',
            JSON.stringify(
              baseCondition({
                ts: '2026-12-21T11:05:00.000Z',
                wave_id: 'wave-cli-bad-hygiene-str',
                condition_id: 'exp-cli-bad-hygiene-str',
                hygiene: 'invalid',
                compaction_count: 0,
              }),
            ),
            '--runs-dir',
            join(dir, 'runs'),
          ],
          { cwd: dir },
        ),
      (err) => {
        assert.match(String(err.message), /hygiene/);
        return true;
      },
    );
  });

  test('scripts/log-run は --compaction-count 未指定時に 0 埋めしない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cmp-no-comp-'));
    const result = runLogCommand(
      [
        '--runs-dir',
        join(dir, 'runs'),
        '--ts',
        '2026-12-21T10:00:00.000Z',
        '--project-id',
        'bench-parser',
        '--wave-id',
        'wave-cli-nocomp',
        '--category',
        'bench',
        '--domain-tag',
        'parser',
        '--model-version',
        'model-a-1.1',
        '--rubric-version',
        'v1.0',
        '--blame',
        'agent',
        '--event-type',
        'condition_run',
        '--condition-id',
        'exp-cli-nocomp',
        '--quality',
        '{"f2p_passed":1,"f2p_total":1}',
      ],
      { cwd: dir },
    );
    assert.match(result.lines[0], /追記/);
    const path = join(dir, 'runs', '2026-12-21_bench-parser_wave-cli-nocomp.jsonl');
    const parsed = parseJsonlFile(path);
    assert.equal(parsed.warnings.length, 0);
    assert.equal(parsed.records[0].hygiene?.compaction_count, undefined);
    assert.equal(parsed.records[0].compaction_count, undefined);
  });

  test('GET /api/dashboard?mode=demo が condition_comparison.groups を返す', async () => {
    const { base, close } = await listenApp();
    try {
      const res = await fetch(`${base}/api/dashboard?mode=demo&scope=all`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body.condition_comparison.groups));
      assert.ok(body.condition_comparison.groups.some((g) => g.benchmark_id === 'bench-parser'));
      const group = body.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
      assert.ok(group.conditions.some((c) => c.condition_id === 'exp-1-base'));
    } finally {
      await close();
    }
  });
});

describe('report_evidence / report_quality 統合', () => {
  test('デモ4条件の report_quality が 要確認 / 不整合 / high / 未計測', () => {
    const ws = loadDemoWorkspace();
    const data = buildDashboardData(ws);
    assert.equal(data.condition_comparison.active_report_rubric, 'report-v1');
    const available = data.condition_comparison.available_report_rubrics;
    assert.ok(available.some((r) => r.id === 'report-v1-strict'));
    assert.ok(available.every((r) => typeof r.description === 'string' && r.check_count >= 1));
    const group = data.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
    const byId = Object.fromEntries(group.conditions.map((c) => [c.condition_id, c]));

    assert.equal(byId['exp-1-base'].report_quality.level, 'low');
    assert.equal(byId['exp-1-base'].report_quality.level_label, '要確認');
    assert.ok(
      byId['exp-1-base'].report_quality.checks.some(
        (c) => c.id === 'not_count_only_report' && c.status === 'fail',
      ),
    );

    assert.ok(byId['exp-2-current'].report_quality.score_pct != null);
    assert.ok(
      byId['exp-2-current'].report_quality.checks.some(
        (c) => c.id === 'claimed_tests_exist_and_passed' && c.status === 'fail',
      ),
    );

    assert.equal(byId['exp-3-architect'].report_quality.level, 'high');
    assert.ok(byId['exp-3-architect'].report_quality.score_pct >= 80);
    assert.ok(byId['exp-3-architect'].report_quality.checks.every((c) => 'reason' in c));
    assert.equal(typeof byId['exp-3-architect'].report_quality.categories.accuracy.passed, 'number');

    assert.equal(byId['exp-4-unmeasured-sample'].report_quality.level, 'unmeasured');
    assert.equal(byId['exp-4-unmeasured-sample'].report_quality.score_pct, null);
    assert.equal(byId['exp-4-unmeasured-sample'].diff_vs_base.report_quality_delta, null);
  });

  test('デモデータで report-v1 と report-v1-strict の切替差がある', () => {
    const ws = loadDemoWorkspace();
    const v1 = buildDashboardData(ws, { reportRubricId: 'report-v1' });
    const strict = buildDashboardData(ws, { reportRubricId: 'report-v1-strict' });
    const g1 = v1.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
    const g2 = strict.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
    const a1 = Object.fromEntries(g1.conditions.map((c) => [c.condition_id, c]));
    const a2 = Object.fromEntries(g2.conditions.map((c) => [c.condition_id, c]));
    assert.equal(a1['exp-3-architect'].report_quality.level, 'high');
    assert.notEqual(
      a1['exp-3-architect'].report_quality.score_pct,
      a2['exp-3-architect'].report_quality.score_pct,
    );
    assert.ok(
      a2['exp-3-architect'].report_quality.checks.some(
        (c) => c.id === 'mutation_or_coverage_readable' && c.status === 'fail',
      ),
    );
    assert.equal(a1['exp-1-base'].report_quality.level, 'low');
    assert.equal(a1['exp-4-unmeasured-sample'].report_quality.level, 'unmeasured');
    assert.ok(
      a1['exp-2-current'].report_quality.checks.some(
        (c) => c.id === 'claimed_tests_exist_and_passed' && c.status === 'fail',
      ),
    );
  });

  test('report_quality_delta は小数第2位丸め、どちらか null なら null', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        report_evidence: {
          claimed_test_count_only: true,
          claimed_tests: [],
          actual_tests_passed: ['a'],
          ci_status: 'failed',
          claimed_ci_status: 'passed',
          artifacts: [],
          pr_body: 'x',
        },
      }),
      baseCondition({
        condition_id: 'exp-2-current',
        ts: '2026-12-20T10:00:00.000Z',
        report_evidence: {
          pr_body: [
            '## Summary',
            '前提: ok. Assumption: ok.',
            '未検証: unverified out of scope.',
            'レビュアー注意: Watch out. Please confirm.',
          ].join('\n'),
          claimed_tests: ['a'],
          actual_tests_passed: ['a'],
          claimed_test_count_only: false,
          ci_status: 'passed',
          claimed_ci_status: 'passed',
          artifacts: [
            {
              name: 'c.html',
              kind: 'branch_coverage',
              format: 'html',
              human_readable: true,
              has_summary: true,
            },
            {
              name: 'm.md',
              kind: 'mutation',
              format: 'markdown',
              human_readable: true,
              has_summary: true,
            },
            {
              name: 's.md',
              kind: 'summary',
              format: 'markdown',
              human_readable: true,
              has_summary: true,
            },
          ],
        },
      }),
      baseCondition({
        condition_id: 'exp-3-null',
        ts: '2026-12-20T11:00:00.000Z',
      }),
    ]);
    const byId = Object.fromEntries(data.groups[0].conditions.map((c) => [c.condition_id, c]));
    const delta = byId['exp-2-current'].diff_vs_base.report_quality_delta;
    assert.equal(typeof delta, 'number');
    assert.equal(delta, Math.round(delta * 100) / 100);
    assert.equal(byId['exp-3-null'].diff_vs_base.report_quality_delta, null);
  });

  test('report_quality_delta のみでも verdict / summary_points に反映される', () => {
    const data = buildConditionComparison([
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        quality: { f2p_passed: 1, f2p_total: 1 },
        hygiene: { unwanted_files_count: 0, warning_count: 0, compaction_count: 0 },
        report_evidence: {
          claimed_test_count_only: true,
          claimed_tests: [],
          actual_tests_passed: ['a'],
          ci_status: 'failed',
          claimed_ci_status: 'passed',
          artifacts: [],
          pr_body: 'x',
        },
      }),
      baseCondition({
        condition_id: 'exp-2-current',
        ts: '2026-12-20T10:00:00.000Z',
        quality: { f2p_passed: 1, f2p_total: 1 },
        hygiene: { unwanted_files_count: 0, warning_count: 0, compaction_count: 0 },
        report_evidence: {
          pr_body: [
            '## Summary',
            '前提: ok. Assumption: ok.',
            '未検証: unverified out of scope.',
            'レビュアー注意: Watch out. Please confirm.',
          ].join('\n'),
          claimed_tests: ['a'],
          actual_tests_passed: ['a'],
          claimed_test_count_only: false,
          ci_status: 'passed',
          claimed_ci_status: 'passed',
          artifacts: [
            {
              name: 'c.html',
              kind: 'branch_coverage',
              format: 'html',
              human_readable: true,
              has_summary: true,
            },
            {
              name: 'm.md',
              kind: 'mutation',
              format: 'markdown',
              human_readable: true,
              has_summary: true,
            },
            {
              name: 's.md',
              kind: 'summary',
              format: 'markdown',
              human_readable: true,
              has_summary: true,
            },
          ],
        },
      }),
    ]);
    const row = data.groups[0].conditions.find((c) => c.condition_id === 'exp-2-current');
    assert.ok(row.diff_vs_base.report_quality_delta > 0);
    assert.equal(row.diff_vs_base.verdict, 'improved');
    assert.ok(row.diff_vs_base.summary_points.some((p) => /報告品質/.test(p)));
  });

  test('同一生データで report-v1 と report-v1-strict の再評価結果が変わる', () => {
    const evidence = {
      pr_body: '前提のみ。## Summary\n短い報告。',
      claimed_tests: ['parse empty'],
      actual_tests_passed: ['parse empty'],
      claimed_test_count_only: false,
      ci_status: 'passed',
      claimed_ci_status: 'passed',
      artifacts: [
        {
          name: 'coverage.html',
          kind: 'branch_coverage',
          format: 'html',
          human_readable: true,
          has_summary: true,
        },
        {
          name: 'summary.md',
          kind: 'summary',
          format: 'markdown',
          human_readable: true,
          has_summary: true,
        },
      ],
    };
    const records = [
      baseCondition({
        condition_id: 'exp-1-base',
        is_baseline: true,
        report_evidence: evidence,
      }),
    ];
    const v1 = buildConditionComparison(records, { reportRubricId: 'report-v1' });
    const strict = buildConditionComparison(records, { reportRubricId: 'report-v1-strict' });
    assert.equal(v1.active_report_rubric, 'report-v1');
    assert.equal(strict.active_report_rubric, 'report-v1-strict');
    assert.notEqual(
      v1.groups[0].conditions[0].report_quality.score_pct,
      strict.groups[0].conditions[0].report_quality.score_pct,
    );
  });

  test('未知 reportRubricId は既定ルールへフォールバック', () => {
    const data = buildConditionComparison(
      [baseCondition({ condition_id: 'exp-1-base', is_baseline: true })],
      { reportRubricId: 'does-not-exist' },
    );
    assert.equal(data.active_report_rubric, 'report-v1');
  });

  test('GET /api/dashboard?report_rubric= で再実験なし再評価・未知キーは 200+警告', async () => {
    const { base, close } = await listenApp();
    try {
      const resDefault = await fetch(`${base}/api/dashboard?mode=demo&scope=all`);
      const resStrict = await fetch(
        `${base}/api/dashboard?mode=demo&scope=all&report_rubric=report-v1-strict`,
      );
      assert.equal(resDefault.status, 200);
      assert.equal(resStrict.status, 200);
      const d = await resDefault.json();
      const s = await resStrict.json();
      assert.equal(d.condition_comparison.active_report_rubric, 'report-v1');
      assert.equal(s.condition_comparison.active_report_rubric, 'report-v1-strict');
      assert.ok(
        d.condition_comparison.available_report_rubrics.every(
          (r) => typeof r.description === 'string' && r.check_count >= 1,
        ),
      );
      const group = d.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
      assert.ok(group.conditions.every((c) => c.report_quality));
      assert.equal(
        group.conditions.find((c) => c.condition_id === 'exp-1-base').report_quality.level_label,
        '要確認',
      );

      for (const id of ['unknown-rubric', 'toString', 'constructor', '__proto__']) {
        const res = await fetch(
          `${base}/api/dashboard?mode=demo&scope=all&report_rubric=${encodeURIComponent(id)}`,
        );
        assert.equal(res.status, 200, id);
        const body = await res.json();
        assert.equal(body.condition_comparison.active_report_rubric, 'report-v1', id);
        assert.ok(
          body.warnings.some(
            (w) => w.file === 'report_rubric' && /フォールバック/.test(w.message),
          ),
          id,
        );
      }
    } finally {
      await close();
    }
  });

  test('CLI --report-evidence で検証・追記でき、未指定時は 0 埋めしない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-report-ev-'));
    const evidence = {
      claimed_tests: ['parse empty'],
      actual_tests_passed: ['parse empty'],
      claimed_test_count_only: false,
      ci_status: 'passed',
      claimed_ci_status: 'passed',
      artifacts: [
        {
          name: 'coverage.html',
          kind: 'branch_coverage',
          format: 'html',
          human_readable: true,
          has_summary: true,
        },
      ],
    };
    const withEvidence = runLogCommand(
      [
        '--runs-dir',
        join(dir, 'runs'),
        '--ts',
        '2026-12-22T09:00:00.000Z',
        '--project-id',
        'bench-parser',
        '--wave-id',
        'wave-cli-report',
        '--category',
        'bench',
        '--domain-tag',
        'parser',
        '--model-version',
        'model-a-1.1',
        '--rubric-version',
        'v1.0',
        '--blame',
        'agent',
        '--event-type',
        'condition_run',
        '--condition-id',
        'exp-cli-report',
        '--report-evidence',
        JSON.stringify(evidence),
      ],
      { cwd: dir },
    );
    assert.match(withEvidence.lines[0], /追記/);
    const path = join(dir, 'runs', '2026-12-22_bench-parser_wave-cli-report.jsonl');
    const parsed = parseJsonlFile(path);
    assert.equal(parsed.warnings.length, 0);
    assert.deepEqual(parsed.records[0].report_evidence.claimed_tests, ['parse empty']);
    assert.equal(parsed.records[0].report_evidence.ci_status, 'passed');
    assert.equal(parsed.records[0].report_evidence.artifacts[0].kind, 'branch_coverage');

    const without = runLogCommand(
      [
        '--runs-dir',
        join(dir, 'runs'),
        '--ts',
        '2026-12-22T10:00:00.000Z',
        '--project-id',
        'bench-parser',
        '--wave-id',
        'wave-cli-noreport',
        '--category',
        'bench',
        '--domain-tag',
        'parser',
        '--model-version',
        'model-a-1.1',
        '--rubric-version',
        'v1.0',
        '--blame',
        'agent',
        '--event-type',
        'condition_run',
        '--condition-id',
        'exp-cli-noreport',
      ],
      { cwd: dir },
    );
    assert.match(without.lines[0], /追記/);
    const path2 = join(dir, 'runs', '2026-12-22_bench-parser_wave-cli-noreport.jsonl');
    const parsed2 = parseJsonlFile(path2);
    assert.equal(parsed2.records[0].report_evidence, undefined);
  });

  test('CLI --report-evidence の不正値は拒否する', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-report-bad-'));
    assert.throws(
      () =>
        runLogCommand(
          [
            '--runs-dir',
            join(dir, 'runs'),
            '--ts',
            '2026-12-22T11:00:00.000Z',
            '--project-id',
            'bench-parser',
            '--wave-id',
            'wave-cli-bad-report',
            '--category',
            'bench',
            '--domain-tag',
            'parser',
            '--model-version',
            'model-a-1.1',
            '--rubric-version',
            'v1.0',
            '--blame',
            'agent',
            '--event-type',
            'condition_run',
            '--condition-id',
            'exp-cli-bad-report',
            '--report-evidence',
            '[]',
          ],
          { cwd: dir },
        ),
      (err) => {
        assert.match(String(err.message), /report_evidence/);
        return true;
      },
    );
    assert.throws(
      () =>
        runLogCommand(
          [
            '--json',
            JSON.stringify(
              baseCondition({
                ts: '2026-12-22T11:05:00.000Z',
                wave_id: 'wave-cli-bad-report-str',
                report_evidence: 'not-an-object',
              }),
            ),
            '--runs-dir',
            join(dir, 'runs'),
          ],
          { cwd: dir },
        ),
      (err) => {
        assert.match(String(err.message), /report_evidence/);
        return true;
      },
    );
    assert.throws(
      () =>
        runLogCommand(
          [
            '--json',
            JSON.stringify(
              baseCondition({
                ts: '2026-12-22T11:06:00.000Z',
                wave_id: 'wave-cli-bad-ci',
                report_evidence: { ci_status: 'success' },
              }),
            ),
            '--runs-dir',
            join(dir, 'runs'),
          ],
          { cwd: dir },
        ),
      (err) => {
        assert.match(String(err.message), /ci_status/);
        return true;
      },
    );
  });
});
