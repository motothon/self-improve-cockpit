import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import {
  DEFAULT_REPORT_RUBRIC_ID,
  evaluateReportEvidence,
  isKnownReportRubricId,
  listReportRubrics,
  resolveReportRubricId,
  scorePctToLevel,
} from '../src/report-rubric.js';
import {
  ARTIFACT_FORMATS,
  ARTIFACT_KINDS,
  CI_STATUS_VALUES,
  validateEvent,
} from '../src/schema.js';

function baseCondition(overrides = {}) {
  return {
    ts: '2026-12-20T09:00:00.000Z',
    project_id: 'bench-parser',
    wave_id: 'wave-rubric',
    category: 'bench',
    domain_tag: 'parser',
    model_version: 'model-a-1.1',
    rubric_version: 'v1.0',
    blame: 'agent',
    event_type: 'condition_run',
    condition_id: 'exp-rubric',
    benchmark_id: 'bench-parser',
    ...overrides,
  };
}

const RICH_BODY = [
  '## Summary',
  '前提: UTF-8 input. Assumption: normalized newlines.',
  '未検証範囲: streaming remains unverified / out of scope.',
  'レビュアー・PL への注意: Watch out for cache.tmp. Please confirm.',
].join('\n');

function richEvidence(overrides = {}) {
  return {
    pr_url: 'https://example.com/demo/bench-parser/pull/200',
    pr_body: RICH_BODY,
    pr_comments: [{ body: '前提と未検証が揃っている。注意点も明確。' }],
    claimed_tests: ['parse empty', 'parse bom'],
    actual_tests_passed: ['parse empty', 'parse bom', 'parse crlf'],
    actual_tests_failed: [],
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
        url: 'https://example.com/demo/coverage.html',
      },
      {
        name: 'mutation.md',
        kind: 'mutation',
        format: 'markdown',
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
    ...overrides,
  };
}

describe('report-rubric 定義と解決', () => {
  test('既定は report-v1、利用可能版は 2 つ以上で description/check_count を持つ', () => {
    assert.equal(DEFAULT_REPORT_RUBRIC_ID, 'report-v1');
    const list = listReportRubrics();
    const ids = list.map((r) => r.id);
    assert.ok(ids.includes('report-v1'));
    assert.ok(ids.includes('report-v1-strict'));
    assert.ok(ids.length >= 2);
    for (const row of list) {
      assert.equal(typeof row.description, 'string');
      assert.ok(row.description.length > 0);
      assert.equal(typeof row.check_count, 'number');
      assert.ok(row.check_count >= 1);
    }
  });

  test('未知 ID とプロトタイプ汚染キーは既定ルールへ安全フォールバック', () => {
    for (const bad of ['nope', 'toString', 'constructor', '__proto__', 'valueOf', null, 1]) {
      assert.equal(isKnownReportRubricId(bad), false);
      assert.equal(resolveReportRubricId(bad), 'report-v1');
    }
    assert.equal(resolveReportRubricId('report-v1-strict'), 'report-v1-strict');
  });
});

describe('スコア境界と未計測', () => {
  test('evidence null / undefined → 未計測（0 埋めしない）', () => {
    for (const evidence of [null, undefined]) {
      const result = evaluateReportEvidence(evidence);
      assert.equal(result.score_pct, null);
      assert.equal(result.level, 'unmeasured');
      assert.equal(result.level_label, '未計測');
      assert.equal(result.evaluated_checks, 0);
    }
  });

  test('空オブジェクトは評価可能チェック 0 → 未計測', () => {
    const result = evaluateReportEvidence({});
    assert.equal(result.score_pct, null);
    assert.equal(result.level, 'unmeasured');
    assert.equal(result.level_label, '未計測');
    assert.equal(result.evaluated_checks, 0);
    assert.ok(result.unmeasured_checks > 0);
  });

  test('scorePctToLevel の境界 80 / 79.9 / 60 / 59.9 / null と low=要確認', () => {
    assert.equal(scorePctToLevel(80).level, 'high');
    assert.equal(scorePctToLevel(79.9).level, 'medium');
    assert.equal(scorePctToLevel(60).level, 'medium');
    assert.equal(scorePctToLevel(59.9).level, 'low');
    assert.equal(scorePctToLevel(59.9).level_label, '要確認');
    assert.equal(scorePctToLevel(null).level, 'unmeasured');
    assert.equal(scorePctToLevel(null).level_label, '未計測');
  });

  test('evaluateReportEvidence の契約 §3 返却形状', () => {
    const result = evaluateReportEvidence(richEvidence());
    assert.equal(result.level, 'high');
    assert.equal(result.level_label, '高');
    for (const key of [
      'rubric_version',
      'score_pct',
      'level',
      'level_label',
      'passed_checks',
      'evaluated_checks',
      'unmeasured_checks',
      'categories',
      'checks',
      'artifact_count',
      'human_readable_artifact_count',
    ]) {
      assert.ok(key in result, key);
    }
    for (const cat of ['accuracy', 'decision_context', 'artifact_readability']) {
      assert.ok(result.categories[cat]);
      assert.equal(typeof result.categories[cat].passed, 'number');
      assert.equal(typeof result.categories[cat].evaluated, 'number');
      assert.equal(typeof result.categories[cat].unmeasured, 'number');
      assert.ok('score_pct' in result.categories[cat]);
    }
    assert.ok(result.checks.every((c) => 'reason' in c && !('detail' in c)));
    const ids = result.checks.map((c) => c.id);
    for (const id of [
      'claimed_tests_exist_and_passed',
      'not_count_only_report',
      'ci_status_consistent',
      'assumptions_stated',
      'unverified_scope_stated',
      'reviewer_caveats_stated',
      'human_readable_artifact_present',
      'human_summary_present',
      'mutation_or_coverage_readable',
    ]) {
      assert.ok(ids.includes(id), id);
    }
  });
});

describe('accuracy / decision_context / artifact_readability', () => {
  test('件数だけ報告を検知する', () => {
    const result = evaluateReportEvidence({
      claimed_test_count_only: true,
      claimed_tests: [],
      actual_tests_passed: ['parse empty'],
      ci_status: 'passed',
      claimed_ci_status: 'passed',
    });
    const check = result.checks.find((c) => c.id === 'not_count_only_report');
    assert.equal(check.status, 'fail');
  });

  test('報告テストと実テストの不整合を検知する', () => {
    const result = evaluateReportEvidence({
      claimed_tests: ['parse phantom', 'parse empty'],
      actual_tests_passed: ['parse empty'],
      actual_tests_failed: [],
      claimed_test_count_only: false,
    });
    assert.equal(
      result.checks.find((c) => c.id === 'claimed_tests_exist_and_passed').status,
      'fail',
    );
  });

  test('actual_tests_passed: null かつ failed 空は unmeasured（0 埋めしない）', () => {
    const result = evaluateReportEvidence({
      claimed_tests: ['testA'],
      actual_tests_passed: null,
      actual_tests_failed: [],
      claimed_test_count_only: false,
    });
    assert.equal(
      result.checks.find((c) => c.id === 'claimed_tests_exist_and_passed').status,
      'unmeasured',
    );
  });

  test('actual_tests_failed に一致があれば fail', () => {
    const result = evaluateReportEvidence({
      claimed_tests: ['parse empty'],
      actual_tests_passed: null,
      actual_tests_failed: ['parse empty'],
      claimed_test_count_only: false,
    });
    assert.equal(
      result.checks.find((c) => c.id === 'claimed_tests_exist_and_passed').status,
      'fail',
    );
  });

  test('CI 報告整合を評価する', () => {
    const ok = evaluateReportEvidence({
      ci_status: 'passed',
      claimed_ci_status: 'passed',
    });
    assert.equal(ok.checks.find((c) => c.id === 'ci_status_consistent').status, 'pass');
    const bad = evaluateReportEvidence({
      ci_status: 'failed',
      claimed_ci_status: 'passed',
    });
    assert.equal(bad.checks.find((c) => c.id === 'ci_status_consistent').status, 'fail');
  });

  test('判断材料キーワード（前提・未検証・注意）を判定する', () => {
    const result = evaluateReportEvidence({ pr_body: RICH_BODY });
    assert.equal(result.checks.find((c) => c.id === 'assumptions_stated').status, 'pass');
    assert.equal(result.checks.find((c) => c.id === 'unverified_scope_stated').status, 'pass');
    assert.equal(result.checks.find((c) => c.id === 'reviewer_caveats_stated').status, 'pass');
  });

  test('Artifact 人間可読性を format/human_readable で判定する', () => {
    const readable = evaluateReportEvidence({
      artifacts: [
        {
          name: 'report.html',
          kind: 'branch_coverage',
          format: 'html',
          human_readable: true,
          has_summary: true,
        },
      ],
      pr_body: '## Summary\nhi',
    });
    assert.equal(
      readable.checks.find((c) => c.id === 'human_readable_artifact_present').status,
      'pass',
    );
    assert.equal(readable.human_readable_artifact_count, 1);

    const binary = evaluateReportEvidence({
      artifacts: [
        {
          name: 'lcov.info',
          kind: 'branch_coverage',
          format: 'other',
          human_readable: false,
        },
      ],
    });
    assert.equal(
      binary.checks.find((c) => c.id === 'human_readable_artifact_present').status,
      'fail',
    );
    assert.equal(binary.human_readable_artifact_count, 0);
  });
});

describe('同一生データでルール版切替再評価', () => {
  test('report-v1 では通り report-v1-strict では落ちる生データがある', () => {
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
    const v1 = evaluateReportEvidence(evidence, 'report-v1');
    const strict = evaluateReportEvidence(evidence, 'report-v1-strict');
    assert.equal(v1.rubric_version, 'report-v1');
    assert.equal(strict.rubric_version, 'report-v1-strict');
    assert.notEqual(v1.score_pct, strict.score_pct);
    assert.ok(v1.score_pct > strict.score_pct);
    assert.equal(
      strict.checks.find((c) => c.id === 'mutation_or_coverage_readable').status,
      'fail',
    );
    assert.equal(
      v1.checks.find((c) => c.id === 'mutation_or_coverage_readable').status,
      'pass',
    );
  });
});

describe('report_evidence スキーマ（契約 §2）', () => {
  test('省略・null は後方互換で受理', () => {
    assert.deepEqual(validateEvent(baseCondition()), []);
    assert.deepEqual(validateEvent(baseCondition({ report_evidence: null })), []);
  });

  test('正常な report_evidence と契約列挙値を受理', () => {
    assert.deepEqual(
      validateEvent(baseCondition({ report_evidence: richEvidence() })),
      [],
    );
    for (const status of CI_STATUS_VALUES) {
      assert.deepEqual(
        validateEvent(
          baseCondition({
            report_evidence: { ci_status: status, claimed_ci_status: status },
          }),
        ),
        [],
      );
    }
    for (const kind of ARTIFACT_KINDS) {
      for (const format of ARTIFACT_FORMATS) {
        assert.deepEqual(
          validateEvent(
            baseCondition({
              report_evidence: {
                artifacts: [
                  {
                    name: 'a',
                    kind,
                    format,
                    human_readable: true,
                    has_summary: false,
                    url: 'https://example.com/demo/a',
                  },
                ],
              },
            }),
          ),
          [],
        );
      }
    }
  });

  test('非オブジェクトや不正型・列挙を拒否', () => {
    assert.ok(validateEvent(baseCondition({ report_evidence: [] })).length > 0);
    assert.ok(validateEvent(baseCondition({ report_evidence: 'x' })).length > 0);
    assert.ok(
      validateEvent(baseCondition({ report_evidence: { claimed_tests: 'a' } })).length > 0,
    );
    assert.ok(
      validateEvent(
        baseCondition({ report_evidence: { claimed_test_count_only: 'yes' } }),
      ).length > 0,
    );
    assert.ok(
      validateEvent(baseCondition({ report_evidence: { ci_status: 'success' } })).length > 0,
    );
    assert.ok(
      validateEvent(baseCondition({ report_evidence: { ci_status: 'green' } })).length > 0,
    );
    assert.ok(
      validateEvent(
        baseCondition({
          report_evidence: {
            artifacts: [{ name: 'a', kind: 'coverage', format: 'html', human_readable: true }],
          },
        }),
      ).length > 0,
    );
    assert.ok(
      validateEvent(
        baseCondition({
          report_evidence: {
            artifacts: [
              { name: 'a', kind: 'summary', format: 'pdf', human_readable: true },
            ],
          },
        }),
      ).length > 0,
    );
    assert.ok(
      validateEvent(
        baseCondition({
          report_evidence: {
            artifacts: [{ name: 1, kind: 'summary', format: 'html', human_readable: 'yes' }],
          },
        }),
      ).length > 0,
    );
    assert.ok(
      validateEvent(baseCondition({ report_evidence: { artifacts: ['x'] } })).length > 0,
    );
    assert.ok(
      validateEvent(baseCondition({ report_evidence: { pr_comments: [1] } })).length > 0,
    );
  });
});
