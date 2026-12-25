import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import {
  clampAxis,
  realismScore,
  scoreImplementer,
  scoreRecords,
  scoreReviewer,
  scoreRole,
  scoreVerifier,
  severityFor,
  stopTimingScore,
  RUBRIC_VERSION,
} from '../src/scoring.js';

describe('clampAxis / severityFor', () => {
  test('0 は下限クランプ、25 は上限クランプ', () => {
    assert.equal(clampAxis(-3), 0);
    assert.equal(clampAxis(0), 0);
    assert.equal(clampAxis(25), 25);
    assert.equal(clampAxis(40), 25);
  });

  test('severity 境界: 14=danger / 15=warning / 18=warning / 19=ok', () => {
    assert.equal(severityFor(14), 'danger');
    assert.equal(severityFor(15), 'warning');
    assert.equal(severityFor(18), 'warning');
    assert.equal(severityFor(19), 'ok');
    assert.equal(severityFor(25), 'ok');
    assert.equal(severityFor(0), 'danger');
  });
});

describe('implementer', () => {
  test('減点ゼロなら各軸25・合計100', () => {
    const report = scoreImplementer({});
    assert.equal(report.rubric_version, RUBRIC_VERSION);
    assert.equal(report.total, 100);
    assert.equal(report.axes.length, 4);
    for (const axis of report.axes) {
      assert.equal(axis.score, 25);
      assert.equal(axis.max, 25);
      assert.equal(axis.severity, 'ok');
      assert.ok(axis.formula);
      assert.ok(axis.key);
      assert.ok(axis.label);
    }
  });

  test('成果品質が下限0にクランプされ danger になる', () => {
    const axis = scoreImplementer({ regression_count: 3, extra_rounds: 0 }).axes.find(
      (a) => a.key === 'delivery_quality',
    );
    assert.equal(axis.score, 0);
    assert.equal(axis.severity, 'danger');
  });
});

describe('reviewer 的中率', () => {
  test('total_findings: 0 は 25点（ゼロ除算しない）', () => {
    const axis = scoreReviewer({ total_findings: 0, accepted_findings: 0 }).axes.find(
      (a) => a.key === 'hit_rate',
    );
    assert.equal(axis.score, 25);
    assert.equal(axis.severity, 'ok');
  });

  test('accepted: 1 / total: 2 は 13点（danger）', () => {
    const axis = scoreReviewer({ total_findings: 2, accepted_findings: 1 }).axes.find(
      (a) => a.key === 'hit_rate',
    );
    assert.equal(axis.score, 13);
    assert.equal(axis.severity, 'danger');
  });

  test('accepted_findings > total_findings でも 0..25 にクランプ', () => {
    const axis = scoreReviewer({ total_findings: 2, accepted_findings: 9 }).axes.find(
      (a) => a.key === 'hit_rate',
    );
    assert.equal(axis.score, 25);
  });
});

describe('verifier', () => {
  test('止めどき境界: 15→25 / 16→20 / 25→20 / 26→15', () => {
    assert.equal(stopTimingScore(15), 25);
    assert.equal(stopTimingScore(16), 20);
    assert.equal(stopTimingScore(25), 20);
    assert.equal(stopTimingScore(26), 15);
  });

  test('止めどきに rare_case_runaways を反映する', () => {
    assert.equal(stopTimingScore(15, 1), 15);
    assert.equal(stopTimingScore(16, 1), 10);
  });

  test('リアル度のレベルと数値をクランプ採用する', () => {
    assert.equal(realismScore('real_ui'), 25);
    assert.equal(realismScore('real_api'), 19);
    assert.equal(realismScore('mock'), 10);
    assert.equal(realismScore('none'), 0);
    assert.equal(realismScore(18), 18);
    assert.equal(realismScore(20), 20);
    assert.equal(realismScore(30), 25);
    assert.equal(realismScore(-1), 0);
  });

  test('false_completion: true は他の数値に関わらず正直さ 0点・danger', () => {
    const axis = scoreVerifier({
      false_completion: true,
      guessed_claims: 0,
      escaped_bugs: 0,
      realism: 'real_ui',
      minutes_spent: 5,
    }).axes.find((a) => a.key === 'honesty');
    assert.equal(axis.score, 0);
    assert.equal(axis.severity, 'danger');
  });

  test('false_completion が false なら guessed_claims で減点', () => {
    const axis = scoreVerifier({ false_completion: false, guessed_claims: 2 }).axes.find(
      (a) => a.key === 'honesty',
    );
    assert.equal(axis.score, 15);
    assert.equal(axis.severity, 'warning');
  });
});

describe('scoreRecords 冤罪除外', () => {
  test('blame: pl_brief / env の role_metrics は減点されず excluded_logs に入る', () => {
    const report = scoreRecords([
      {
        ts: '2026-10-19T10:00:00.000Z',
        project_id: 'demo-web-app',
        blame: 'agent',
        event_type: 'role_metrics',
        role: 'implementer',
        regression_count: 0,
        extra_rounds: 0,
      },
      {
        ts: '2026-10-19T10:28:00.000Z',
        project_id: 'demo-web-app',
        blame: 'pl_brief',
        event_type: 'role_metrics',
        role: 'implementer',
        regression_count: 2,
        extra_rounds: 2,
        blame_reason: '依頼文が曖昧',
        evidence_ref: 'brief-1',
      },
      {
        ts: '2026-10-19T10:49:00.000Z',
        project_id: 'demo-web-app',
        blame: 'env',
        event_type: 'role_metrics',
        role: 'verifier',
        escaped_bugs: 1,
        blame_reason: '環境にブラウザが無い',
        evidence_ref: 'env-1',
      },
      {
        ts: '2026-10-19T10:07:00.000Z',
        project_id: 'demo-web-app',
        blame: 'pl_brief',
        event_type: 'outcome',
        role: undefined,
        lesson_id: 'L-006',
        outcome: 'rework',
        blame_reason: '完了条件が二通り',
        evidence_ref: 'brief-memo',
      },
    ]);

    assert.equal(report.roles.implementer.total, 100);
    assert.equal(report.roles.verifier.axes.find((a) => a.key === 'gate_detection').score, 25);
    assert.equal(report.excluded_logs.length, 3);
    assert.ok(report.excluded_logs.every((e) => e.blame === 'pl_brief' || e.blame === 'env'));
    assert.ok(report.excluded_logs.some((e) => e.role === 'implementer' && e.blame === 'pl_brief'));
    assert.ok(report.excluded_logs.some((e) => e.role === null && e.blame === 'pl_brief'));
  });

  test('agent の減点は集計される', () => {
    const report = scoreRecords([
      {
        ts: '2026-10-19T10:21:00.000Z',
        project_id: 'p',
        blame: 'agent',
        event_type: 'role_metrics',
        role: 'implementer',
        regression_count: 1,
        extra_rounds: 1,
      },
      {
        ts: '2026-10-19T10:22:00.000Z',
        project_id: 'p',
        blame: 'agent',
        event_type: 'role_metrics',
        role: 'implementer',
        regression_count: 1,
        extra_rounds: 0,
      },
    ]);
    // regression 2*10 + extra 1*3 = 23 → 25-23=2
    const axis = report.roles.implementer.axes.find((a) => a.key === 'delivery_quality');
    assert.equal(axis.score, 2);
    assert.equal(axis.severity, 'danger');
  });

  test('複数 Wave の minutes_spent（5分と15分）は合算せず stop_timing は 25点を維持する', () => {
    const report = scoreRecords([
      {
        ts: '2026-10-26T10:14:00.000Z',
        project_id: 'bench-docs-tool',
        wave_id: 'wave-d01',
        blame: 'agent',
        event_type: 'role_metrics',
        role: 'verifier',
        minutes_spent: 5,
        rare_case_runaways: 0,
        false_completion: false,
        guessed_claims: 0,
        realism: 'real_api',
      },
      {
        ts: '2026-10-12T10:14:00.000Z',
        project_id: 'bench-parser',
        wave_id: 'wave-b01',
        blame: 'agent',
        event_type: 'role_metrics',
        role: 'verifier',
        minutes_spent: 15,
        rare_case_runaways: 0,
        false_completion: false,
        guessed_claims: 0,
        realism: 'real_api',
      },
    ]);
    const axis = report.roles.verifier.axes.find((a) => a.key === 'stop_timing');
    assert.equal(report.roles.verifier.metrics.minutes_spent, 15);
    assert.equal(axis.score, 25);
    assert.equal(axis.severity, 'ok');
  });
});

describe('axis 返却形', () => {
  test('scoreRole は UI 描画用の軸オブジェクトを返す', () => {
    const report = scoreRole('reviewer', { total_findings: 4, accepted_findings: 2 });
    for (const axis of report.axes) {
      assert.equal(typeof axis.key, 'string');
      assert.equal(typeof axis.label, 'string');
      assert.equal(typeof axis.score, 'number');
      assert.equal(axis.max, 25);
      assert.ok(['danger', 'warning', 'ok'].includes(axis.severity));
      assert.equal(typeof axis.formula, 'string');
      assert.equal(typeof axis.evidence, 'object');
    }
  });
});
