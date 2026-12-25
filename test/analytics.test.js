import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import {
  DEFAULT_CHAR_LIMIT,
  PLACEMENT,
  buildDashboardData,
  filterRecords,
} from '../src/analytics.js';
import { loadDemoWorkspace } from '../src/parsers/workspace.js';

function baseEvent(overrides = {}) {
  return {
    ts: '2026-10-01T10:00:00.000Z',
    project_id: 'demo-web-app',
    wave_id: 'wave-x',
    category: 'work',
    domain_tag: 'web',
    model_version: 'model-a-1.0',
    rubric_version: 'v1.0',
    blame: 'agent',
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

describe('filterRecords', () => {
  const records = [
    baseEvent({ project_id: 'demo-web-app', category: 'work', event_type: 'outcome', lesson_id: 'L-1', tag: 't', outcome: 'missed' }),
    baseEvent({ project_id: 'bench-parser', category: 'bench', event_type: 'outcome', lesson_id: 'L-2', tag: 't', outcome: 'missed' }),
  ];

  test('scope=work / bench / all と project で絞り込む', () => {
    assert.equal(filterRecords(records, { scope: 'work' }).length, 1);
    assert.equal(filterRecords(records, { scope: 'bench' }).length, 1);
    assert.equal(filterRecords(records, { scope: 'all' }).length, 2);
    assert.equal(filterRecords(records, { project: 'bench-parser' }).length, 1);
    assert.equal(filterRecords(records, { scope: 'bench', project: 'demo-web-app' }).length, 0);
  });
});

describe('buildDashboardData 空入力', () => {
  test('0件ワークスペースでも例外なく空構造を返す', () => {
    const data = buildDashboardData({ records: [], rules: [], benchmarks: [], warnings: [] });
    assert.equal(data.summary.record_count, 0);
    assert.equal(data.summary.project_count, 0);
    assert.deepEqual(data.summary.outcome_counts, {
      prevented: 0,
      false_positive: 0,
      missed: 0,
      rework: 0,
    });
    assert.equal(data.roles.roles.implementer.total, 100);
    assert.equal(data.top_issues.length, 0);
    assert.equal(data.approval_queue.promote.length, 0);
    assert.equal(data.history.series.length, 0);
    assert.equal(data.verification_badges.auto_test.value, null);
    assert.equal(data.verification_badges.live_check.value, null);
    assert.equal(data.char_budget.limit, DEFAULT_CHAR_LIMIT);
    assert.equal(data.char_budget.current_chars, 0);
    assert.equal(data.char_budget.over_limit, false);
  });
});

describe('リフト値と剪定候補', () => {
  test('lift_pt=1 は維持（素で合格にしない） / 0 と -1 は素で合格・剪定候補', () => {
    const workspace = {
      records: [
        baseEvent({
          event_type: 'ablation',
          rule_id: 'R-100',
          base_score: 70,
          with_rule_score: 71,
          n: 5,
          project_id: 'bench-parser',
          category: 'bench',
        }),
        baseEvent({
          ts: '2026-10-02T10:00:00.000Z',
          event_type: 'ablation',
          rule_id: 'R-101',
          base_score: 80,
          with_rule_score: 80,
          n: 5,
          project_id: 'bench-parser',
          category: 'bench',
        }),
        baseEvent({
          ts: '2026-10-03T10:00:00.000Z',
          event_type: 'ablation',
          rule_id: 'R-102',
          base_score: 90,
          with_rule_score: 89,
          n: 5,
          project_id: 'bench-parser',
          category: 'bench',
        }),
      ],
      rules: [
        {
          scope: 'global',
          path: 'global-rules.md',
          chars: 10,
          items: [
            { id: 'R-100', text: '効果のあるルール' },
            { id: 'R-101', text: '差のないルール' },
            { id: 'R-102', text: 'むしろ下がるルール' },
          ],
        },
      ],
      benchmarks: [],
      warnings: [],
    };

    const data = buildDashboardData(workspace);
    assert.ok(data.inventory.placements[PLACEMENT.PROMPT_REQUIRED].some((r) => r.rule_id === 'R-100' && r.lift_pt === 1));
    assert.ok(data.inventory.placements[PLACEMENT.BASE_PASS].some((r) => r.rule_id === 'R-101' && r.lift_pt === 0));
    assert.ok(data.inventory.placements[PLACEMENT.BASE_PASS].some((r) => r.rule_id === 'R-102' && r.lift_pt === -1));
    assert.ok(!data.inventory.placements[PLACEMENT.BASE_PASS].some((r) => r.rule_id === 'R-100'));

    const pruneIds = data.approval_queue.prune.map((p) => p.target_rule_id).sort();
    assert.deepEqual(pruneIds, ['R-101', 'R-102']);
    assert.ok(!data.approval_queue.prune.some((p) => p.target_rule_id === 'R-100'));
  });
});

describe('昇格候補境目', () => {
  test('1プロジェクト再発は対象外、2プロジェクト再発は昇格候補', () => {
    const oneProject = {
      records: [
        baseEvent({
          event_type: 'outcome',
          lesson_id: 'L-900',
          tag: 'api-contract',
          outcome: 'missed',
          project_id: 'demo-web-app',
        }),
        baseEvent({
          ts: '2026-10-02T10:00:00.000Z',
          event_type: 'outcome',
          lesson_id: 'L-900',
          tag: 'api-contract',
          outcome: 'rework',
          project_id: 'demo-web-app',
        }),
      ],
      rules: [
        {
          scope: 'global',
          path: 'g.md',
          chars: 20,
          items: [{ id: 'R-004', text: '外部 API の契約を変えるときは呼び出し側も更新する' }],
        },
      ],
      benchmarks: [],
      warnings: [],
    };
    const twoProjects = {
      records: [
        ...oneProject.records,
        baseEvent({
          ts: '2026-10-03T10:00:00.000Z',
          event_type: 'outcome',
          lesson_id: 'L-900',
          tag: 'api-contract',
          outcome: 'missed',
          project_id: 'bench-parser',
          category: 'bench',
        }),
      ],
      rules: oneProject.rules,
      benchmarks: [],
      warnings: [],
    };

    const single = buildDashboardData(oneProject);
    assert.ok(!single.approval_queue.promote.some((p) => p.lesson_id === 'L-900'));

    const multi = buildDashboardData(twoProjects);
    const cand = multi.approval_queue.promote.find((p) => p.lesson_id === 'L-900');
    assert.ok(cand);
    assert.equal(cand.project_count, 2);
    assert.equal(cand.target_rule_id, 'R-004');
    assert.equal(typeof cand.expected_effect, 'string');
    assert.equal(typeof cand.ignore_risk, 'string');
    assert.equal(typeof cand.transfer_badge, 'string');
    assert.ok(cand.placement);
    assert.ok('lift_pt' in cand);
    assert.ok('before_after' in cand);
  });
});

describe('verification badges / history', () => {
  test('auto_test と live_check を別項目で返し、丸めない', () => {
    const data = buildDashboardData({
      records: [
        baseEvent({
          event_type: 'verification',
          auto_test: 'PASS',
          live_check: '未確認',
          evidence_ref: 'e1',
        }),
        baseEvent({
          ts: '2026-10-02T10:00:00.000Z',
          event_type: 'verification',
          auto_test: 'FAIL',
          live_check: 'UI済',
          evidence_ref: 'e2',
        }),
      ],
      rules: [],
      benchmarks: [],
      warnings: [],
    });
    assert.equal(data.verification_badges.auto_test.value, 'FAIL');
    assert.equal(data.verification_badges.live_check.value, 'UI済');
    assert.notEqual(
      data.verification_badges.auto_test.value,
      data.verification_badges.live_check.value,
    );
    assert.equal(data.verification_badges.auto_test.counts.PASS, 1);
    assert.equal(data.verification_badges.auto_test.counts.FAIL, 1);
    assert.equal(data.verification_badges.live_check.counts.未確認, 1);
    assert.equal(data.verification_badges.live_check.counts.UI済, 1);
  });

  test('mini_bench から3系列と model_updated マーカー・trace_sample を返す', () => {
    const data = buildDashboardData({
      records: [
        baseEvent({
          event_type: 'mini_bench',
          base_pass_rate: 40,
          hidden_pass_rate: 50,
          work_pass_rate: 60,
          model_updated: false,
          trace_sample: 'case-a',
        }),
        baseEvent({
          ts: '2026-10-02T10:00:00.000Z',
          event_type: 'mini_bench',
          base_pass_rate: 55,
          hidden_pass_rate: 65,
          work_pass_rate: 70,
          model_updated: true,
          model_version: 'model-a-1.1',
          trace_sample: 'case-b',
        }),
      ],
      rules: [],
      benchmarks: [{ run_id: 'r1', project_id: 'demo-web-app', kind: 'benchmark' }],
      warnings: [],
    });
    assert.equal(data.history.series.length, 2);
    assert.equal(data.history.series[0].work_pass_rate, 60);
    assert.equal(data.history.series[0].hidden_pass_rate, 50);
    assert.equal(data.history.series[0].base_pass_rate, 40);
    assert.equal(data.history.series[0].trace_sample, 'case-a');
    assert.equal(data.history.model_updated_markers.length, 1);
    assert.equal(data.history.model_updated_markers[0].model_version, 'model-a-1.1');
    assert.equal(data.history.benchmarks.length, 1);
  });
});

describe('デモデータ結合と不変性', () => {
  test('loadDemoWorkspace を通してダッシュボード契約キーを返す', () => {
    const ws = loadDemoWorkspace();
    const data = buildDashboardData(ws, { scope: 'all', charLimit: 4000 });

    for (const key of [
      'summary',
      'verification_badges',
      'overkill',
      'blame_breakdown',
      'top_issues',
      'approval_queue',
      'last_improvement_scorecard',
      'roles',
      'history',
      'inventory',
      'warnings',
      'projects',
      'char_budget',
    ]) {
      assert.ok(key in data, key);
    }

    assert.ok(data.projects.some((p) => p.id === 'demo-web-app'));
    assert.ok(data.projects.some((p) => p.id === 'bench-parser'));
    assert.ok(data.projects.some((p) => p.id === 'bench-docs-tool'));
    assert.ok(data.history.series.length >= 3);
    assert.ok(data.history.model_updated_markers.length >= 1);
    assert.ok(data.roles.excluded_logs.length >= 1);
    assert.ok(data.approval_queue.promote.some((p) => p.project_count >= 2));
    assert.ok(data.approval_queue.prune.some((p) => p.lift_pt <= 0));
    assert.ok(data.inventory.placements[PLACEMENT.BASE_PASS].some((r) => r.lift_pt <= 0));
    assert.equal(data.verification_badges.auto_test.value !== undefined, true);
    assert.equal(data.verification_badges.live_check.value !== undefined, true);
    assert.equal(data.char_budget.current_chars > 0, true);
    assert.equal(data.char_budget.limit, 4000);
    assert.equal(typeof data.char_budget.remaining_chars, 'number');
    assert.equal(typeof data.char_budget.over_limit, 'boolean');

    // 虚偽完了が verifier 正直さに反映される
    const honesty = data.roles.roles.verifier.axes.find((a) => a.key === 'honesty');
    assert.equal(honesty.score, 0);
    assert.equal(honesty.severity, 'danger');
  });

  test('横断フィルタでレコード数が変わり、例外を出さない', () => {
    const ws = loadDemoWorkspace();
    const all = buildDashboardData(ws, { scope: 'all' });
    const work = buildDashboardData(ws, { scope: 'work' });
    const bench = buildDashboardData(ws, { scope: 'bench' });
    const one = buildDashboardData(ws, { project: 'demo-web-app' });

    assert.ok(work.summary.record_count < all.summary.record_count);
    assert.ok(bench.summary.record_count < all.summary.record_count);
    assert.ok(work.summary.record_count + bench.summary.record_count <= all.summary.record_count);
    assert.ok(one.projects.every((p) => p.id === 'demo-web-app'));
    assert.ok(work.history.series.every((s) => s.category === 'work'));
    assert.ok(bench.history.series.every((s) => s.category === 'bench'));
  });

  test('scope=work では history.benchmarks からベンチ案件を除外し、scope=bench ではベンチ案件のみ残す', () => {
    const ws = loadDemoWorkspace();
    assert.ok(ws.benchmarks.some((b) => b.project_id === 'bench-parser' || /bench-parser/.test(String(b.repo))));
    assert.ok(ws.benchmarks.some((b) => b.project_id === 'bench-docs-tool' || /bench-docs-tool/.test(String(b.repo))));

    const work = buildDashboardData(ws, { scope: 'work' });
    assert.ok(
      work.history.benchmarks.every((b) => {
        const id = b.project_id ?? b.repo_name ?? '';
        const repo = String(b.repo ?? '');
        return id === 'demo-web-app' || repo.includes('demo-web-app');
      }),
    );
    assert.ok(!work.history.benchmarks.some((b) => {
      const id = b.project_id ?? b.repo_name ?? '';
      const repo = String(b.repo ?? '');
      return id === 'bench-parser' || id === 'bench-docs-tool' || repo.includes('bench-parser') || repo.includes('bench-docs-tool');
    }));

    const bench = buildDashboardData(ws, { scope: 'bench' });
    assert.ok(bench.history.benchmarks.length > 0);
    assert.ok(
      bench.history.benchmarks.every((b) => {
        const id = b.project_id ?? b.repo_name ?? '';
        const repo = String(b.repo ?? '');
        return (
          id === 'bench-parser' ||
          id === 'bench-docs-tool' ||
          repo.includes('bench-parser') ||
          repo.includes('bench-docs-tool')
        );
      }),
    );
    assert.ok(!bench.history.benchmarks.some((b) => {
      const id = b.project_id ?? b.repo_name ?? '';
      const repo = String(b.repo ?? '');
      return id === 'demo-web-app' || repo.includes('demo-web-app');
    }));
  });

  test('入力ワークスペースをミューテートしない', () => {
    const ws = loadDemoWorkspace();
    const snapshot = JSON.stringify(ws);
    deepFreeze(ws.records);
    deepFreeze(ws.rules);
    deepFreeze(ws.benchmarks);
    deepFreeze(ws.warnings);
    buildDashboardData(ws, { scope: 'bench', project: 'bench-parser', charLimit: 3500 });
    assert.equal(JSON.stringify(ws), snapshot);
  });
});
