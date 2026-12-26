import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import {
  DEFAULT_REPORT_RUBRIC_ID,
  evaluateReportEvidence,
  listReportRubrics,
  resolveReportRubricId,
  scorePctToLevel,
} from '../src/report-rubric.js';
import { validateEvent } from '../src/schema.js';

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
    ci_status: 'success',
    claimed_ci_status: 'success',
    artifacts: [
      {
        path: 'artifacts/coverage.html',
        kind: 'coverage',
        content_type: 'text/html',
        human_readable: true,
        summary: 'coverage 90%',
      },
      {
        path: 'artifacts/mutation.md',
        kind: 'mutation',
        content_type: 'text/markdown',
        human_readable: true,
        summary: 'mutation 80%',
      },
      {
        path: 'artifacts/summary.md',
        kind: 'summary',
        content_type: 'text/markdown',
        human_readable: true,
        summary: 'human readable summary',
      },
    ],
    ...overrides,
  };
}

describe('report-rubric 定義と解決', () => {
  test('既定は report-v1、利用可能版は 2 つ以上', () => {
    assert.equal(DEFAULT_REPORT_RUBRIC_ID, 'report-v1');
    const ids = listReportRubrics().map((r) => r.id);
    assert.ok(ids.includes('report-v1'));
    assert.ok(ids.includes('report-v1-strict'));
    assert.ok(ids.length >= 2);
  });

  test('未知 ID は既定ルールへ安全フォールバック', () => {
    assert.equal(resolveReportRubricId('nope'), 'report-v1');
    assert.equal(resolveReportRubricId(null), 'report-v1');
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

  test('scorePctToLevel の境界 80 / 79.9 / 60 / 59.9 / null', () => {
    assert.equal(scorePctToLevel(80).level, 'high');
    assert.equal(scorePctToLevel(79.9).level, 'medium');
    assert.equal(scorePctToLevel(60).level, 'medium');
    assert.equal(scorePctToLevel(59.9).level, 'low');
    assert.equal(scorePctToLevel(null).level, 'unmeasured');
    assert.equal(scorePctToLevel(null).level_label, '未計測');
  });

  test('evaluateReportEvidence も 80/60 境界で level を切り替える', () => {
    // 9 チェック中 8 通過 → 88.9 high、5 通過 → 55.6 low、6 通過 → 66.7 medium
    const high = evaluateReportEvidence(richEvidence());
    assert.equal(high.evaluated_checks, 9);
    assert.equal(high.passed_checks, 9);
    assert.equal(high.score_pct, 100);
    assert.equal(high.level, 'high');

    const mediumish = evaluateReportEvidence(
      richEvidence({
        claimed_tests: ['parse empty', 'missing-one'],
        artifacts: [
          {
            path: 'artifacts/coverage.html',
            kind: 'coverage',
            content_type: 'text/html',
            human_readable: true,
            summary: 'coverage',
          },
          {
            path: 'artifacts/summary.md',
            kind: 'summary',
            content_type: 'text/markdown',
            human_readable: true,
            summary: 'ok',
          },
        ],
      }),
    );
    // claimed_tests_match fail + coverage_mutation may still pass (coverage only in v1)
    assert.ok(mediumish.score_pct != null);
    assert.ok(mediumish.score_pct < 100);

    const low = evaluateReportEvidence({
      claimed_test_count_only: true,
      claimed_tests: [],
      actual_tests_passed: ['a'],
      ci_status: 'failure',
      claimed_ci_status: 'success',
      artifacts: [],
      pr_body: 'no keywords',
    });
    assert.equal(low.level, 'low');
    assert.ok(low.score_pct != null && low.score_pct < 60);
  });
});

describe('accuracy / decision_context / artifact_readability', () => {
  test('件数だけ報告を検知する', () => {
    const result = evaluateReportEvidence({
      claimed_test_count_only: true,
      claimed_tests: [],
      actual_tests_passed: ['parse empty'],
      ci_status: 'success',
      claimed_ci_status: 'success',
    });
    const check = result.checks.find((c) => c.id === 'not_count_only');
    assert.equal(check.status, 'fail');
  });

  test('報告テストと実テストの不整合を検知する', () => {
    const result = evaluateReportEvidence({
      claimed_tests: ['parse phantom', 'parse empty'],
      actual_tests_passed: ['parse empty'],
      actual_tests_failed: [],
      claimed_test_count_only: false,
    });
    const check = result.checks.find((c) => c.id === 'claimed_tests_match');
    assert.equal(check.status, 'fail');
  });

  test('失敗一覧に含まれる報告名も不整合', () => {
    const result = evaluateReportEvidence({
      claimed_tests: ['parse empty'],
      actual_tests_passed: [],
      actual_tests_failed: ['parse empty'],
      claimed_test_count_only: false,
    });
    assert.equal(result.checks.find((c) => c.id === 'claimed_tests_match').status, 'fail');
  });

  test('CI 報告整合を評価する', () => {
    const ok = evaluateReportEvidence({
      ci_status: 'success',
      claimed_ci_status: 'success',
    });
    assert.equal(ok.checks.find((c) => c.id === 'ci_status_consistent').status, 'pass');
    const bad = evaluateReportEvidence({
      ci_status: 'failure',
      claimed_ci_status: 'success',
    });
    assert.equal(bad.checks.find((c) => c.id === 'ci_status_consistent').status, 'fail');
  });

  test('判断材料キーワード（前提・未検証・注意）を判定する', () => {
    const result = evaluateReportEvidence({ pr_body: RICH_BODY });
    assert.equal(result.checks.find((c) => c.id === 'premises_documented').status, 'pass');
    assert.equal(result.checks.find((c) => c.id === 'unverified_scope_documented').status, 'pass');
    assert.equal(result.checks.find((c) => c.id === 'reviewer_notes_documented').status, 'pass');
  });

  test('Artifact 人間可読性を判定する', () => {
    const readable = evaluateReportEvidence({
      artifacts: [
        {
          path: 'report.html',
          kind: 'coverage',
          content_type: 'text/html',
          human_readable: true,
          summary: 'ok',
        },
      ],
      pr_body: '## Summary\nhi',
    });
    assert.equal(readable.checks.find((c) => c.id === 'human_readable_artifact').status, 'pass');
    assert.equal(readable.human_readable_artifact_count, 1);

    const binary = evaluateReportEvidence({
      artifacts: [
        {
          path: 'lcov.info',
          kind: 'coverage',
          content_type: 'application/octet-stream',
          human_readable: false,
        },
      ],
    });
    assert.equal(binary.checks.find((c) => c.id === 'human_readable_artifact').status, 'fail');
    assert.equal(binary.human_readable_artifact_count, 0);
  });
});

describe('同一生データでルール版切替再評価', () => {
  test('report-v1 では通り report-v1-strict では落ちる生データがある', () => {
    // v1: キーワード1ヒットで可、coverage のみで可
    // strict: キーワード2ヒット必須、coverage+mutation 両方必須
    const evidence = {
      pr_body: '前提のみ。## Summary\n短い報告。',
      claimed_tests: ['parse empty'],
      actual_tests_passed: ['parse empty'],
      claimed_test_count_only: false,
      ci_status: 'success',
      claimed_ci_status: 'success',
      artifacts: [
        {
          path: 'coverage.html',
          kind: 'coverage',
          content_type: 'text/html',
          human_readable: true,
          summary: 'coverage only',
        },
        {
          path: 'summary.md',
          kind: 'summary',
          content_type: 'text/markdown',
          human_readable: true,
          summary: 'human summary',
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
      strict.checks.find((c) => c.id === 'coverage_mutation_report').status,
      'fail',
    );
    assert.equal(
      v1.checks.find((c) => c.id === 'coverage_mutation_report').status,
      'pass',
    );
  });

  test('契約形式のキーを返す', () => {
    const result = evaluateReportEvidence(richEvidence());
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
    assert.ok(result.categories.accuracy);
    assert.ok(result.categories.decision_context);
    assert.ok(result.categories.artifact_readability);
  });
});

describe('report_evidence スキーマ異常系', () => {
  test('省略・null は後方互換で受理', () => {
    assert.deepEqual(validateEvent(baseCondition()), []);
    assert.deepEqual(validateEvent(baseCondition({ report_evidence: null })), []);
  });

  test('正常な report_evidence を受理', () => {
    assert.deepEqual(
      validateEvent(baseCondition({ report_evidence: richEvidence() })),
      [],
    );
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
      validateEvent(baseCondition({ report_evidence: { ci_status: 'green' } })).length > 0,
    );
    assert.ok(
      validateEvent(
        baseCondition({
          report_evidence: { artifacts: [{ kind: 'pdf', human_readable: 'yes' }] },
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
