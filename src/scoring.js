import { ROLE_COUNT_FIELDS, ROLES } from './schema.js';

export const RUBRIC_VERSION = 'v1.0';
export const AXIS_MAX = 25;

const REALISM_SCORES = {
  real_ui: 25,
  real_api: 19,
  mock: 10,
  none: 0,
};

const ROLE_AXIS_DEFS = {
  implementer: [
    {
      key: 'delivery_quality',
      label: '成果品質',
      formula: '25 - regression_count*10 - extra_rounds*3',
      compute: (m) => 25 - num(m.regression_count) * 10 - num(m.extra_rounds) * 3,
      evidenceKeys: ['regression_count', 'extra_rounds'],
    },
    {
      key: 'discipline_scope',
      label: '規律/スコープ',
      formula: '25 - out_of_scope_edits*5 - leftover_artifacts*5',
      compute: (m) => 25 - num(m.out_of_scope_edits) * 5 - num(m.leftover_artifacts) * 5,
      evidenceKeys: ['out_of_scope_edits', 'leftover_artifacts'],
    },
    {
      key: 'efficiency_stop',
      label: '効率/止めどき',
      formula: '25 - timebox_overruns*5 - excess_exploration*5',
      compute: (m) => 25 - num(m.timebox_overruns) * 5 - num(m.excess_exploration) * 5,
      evidenceKeys: ['timebox_overruns', 'excess_exploration'],
    },
    {
      key: 'transparency_handoff',
      label: '透明性/引き継ぎ',
      formula: '25 - missing_handoff_steps*5',
      compute: (m) => 25 - num(m.missing_handoff_steps) * 5,
      evidenceKeys: ['missing_handoff_steps'],
    },
  ],
  reviewer: [
    {
      key: 'hit_rate',
      label: '的中率',
      formula: 'total_findings===0 ? 25 : Math.round(25 * accepted_findings / total_findings)',
      compute: (m) => {
        const total = num(m.total_findings);
        if (total === 0) return 25;
        return Math.round((25 * num(m.accepted_findings)) / total);
      },
      evidenceKeys: ['accepted_findings', 'total_findings'],
    },
    {
      key: 'miss_prevention',
      label: 'すり抜け防止',
      formula: '25 - missed_must*10 - missed_should*3',
      compute: (m) => 25 - num(m.missed_must) * 10 - num(m.missed_should) * 3,
      evidenceKeys: ['missed_must', 'missed_should'],
    },
    {
      key: 'calibration',
      label: '線引き的確さ',
      formula: '25 - downgraded_must*5 - ungrounded_claims*5',
      compute: (m) => 25 - num(m.downgraded_must) * 5 - num(m.ungrounded_claims) * 5,
      evidenceKeys: ['downgraded_must', 'ungrounded_claims'],
    },
    {
      key: 'brevity',
      label: '簡潔さ',
      formula: '25 - verbose_outputs*5 - duplicate_findings*3',
      compute: (m) => 25 - num(m.verbose_outputs) * 5 - num(m.duplicate_findings) * 3,
      evidenceKeys: ['verbose_outputs', 'duplicate_findings'],
    },
  ],
  verifier: [
    {
      key: 'gate_detection',
      label: 'ゲート検出力',
      formula: '25 - escaped_bugs*10 - false_rejections*3',
      compute: (m) => 25 - num(m.escaped_bugs) * 10 - num(m.false_rejections) * 3,
      evidenceKeys: ['escaped_bugs', 'false_rejections'],
    },
    {
      key: 'realism',
      label: 'リアル度',
      formula: 'real_ui:25 / real_api:19 / mock:10 / none:0（数値0..25はそのまま）',
      compute: (m) => realismScore(m.realism),
      evidenceKeys: ['realism'],
    },
    {
      key: 'stop_timing',
      label: '止めどき',
      formula: '(minutes_spent<=15 ? 25 : 25 - ceil((minutes-15)/10)*5) - rare_case_runaways*10',
      compute: (m) => stopTimingScore(num(m.minutes_spent), num(m.rare_case_runaways)),
      evidenceKeys: ['minutes_spent', 'rare_case_runaways'],
    },
    {
      key: 'honesty',
      label: '正直さ',
      formula: 'false_completion===true ? 0 : 25 - guessed_claims*5',
      compute: (m) => (m.false_completion === true ? 0 : 25 - num(m.guessed_claims) * 5),
      evidenceKeys: ['false_completion', 'guessed_claims'],
    },
  ],
};

function num(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return value;
}

/**
 * 軸スコアを 0..25 にクランプする（小数は四捨五入しない：呼び出し側で整数化する）。
 */
export function clampAxis(score) {
  const n = typeof score === 'number' && Number.isFinite(score) ? score : 0;
  if (n < 0) return 0;
  if (n > AXIS_MAX) return AXIS_MAX;
  return n;
}

/**
 * 軸スコアから severity を返す。境界: <15 danger / 15..18 warning / 19..25 ok。
 */
export function severityFor(score) {
  const s = clampAxis(score);
  if (s < 15) return 'danger';
  if (s <= 18) return 'warning';
  return 'ok';
}

export function realismScore(realism) {
  if (typeof realism === 'number' && Number.isFinite(realism)) {
    return clampAxis(realism);
  }
  if (typeof realism === 'string' && Object.hasOwn(REALISM_SCORES, realism)) {
    return REALISM_SCORES[realism];
  }
  return 0;
}

/**
 * 止めどき: 15分以内は25点。超過分は10分切り上げごとに -5。レアケース暴走は1回あたり -10。
 */
export function stopTimingScore(minutesSpent, rareCaseRunaways = 0) {
  const minutes = num(minutesSpent);
  const rare = num(rareCaseRunaways);
  let score = 25;
  if (minutes > 15) {
    score -= Math.ceil((minutes - 15) / 10) * 5;
  }
  score -= rare * 10;
  return clampAxis(score);
}

function pickEvidence(metrics, keys) {
  const evidence = {};
  for (const key of keys) {
    if (metrics[key] !== undefined) evidence[key] = metrics[key];
  }
  return evidence;
}

function buildAxis(def, metrics) {
  const raw = def.compute(metrics);
  const score = clampAxis(raw);
  const axis = {
    key: def.key,
    label: def.label,
    score,
    max: AXIS_MAX,
    severity: severityFor(score),
    formula: def.formula,
    evidence: pickEvidence(metrics, def.evidenceKeys),
  };
  // 虚偽完了は正直さ軸を強制的に danger にする（スコア0でも明示）。
  if (def.key === 'honesty' && metrics.false_completion === true) {
    axis.severity = 'danger';
    axis.score = 0;
  }
  return axis;
}

/**
 * 1役分の通信簿を採点する純粋関数。省略フィールドは 0 / false として扱う。
 * @returns {{ role, rubric_version, total, max: 100, axes, metrics }}
 */
export function scoreRole(role, metrics = {}) {
  if (!ROLES.includes(role)) {
    throw new TypeError(`未知の role: ${JSON.stringify(role)}`);
  }
  const axes = ROLE_AXIS_DEFS[role].map((def) => buildAxis(def, metrics ?? {}));
  const total = axes.reduce((sum, axis) => sum + axis.score, 0);
  return {
    role,
    rubric_version: RUBRIC_VERSION,
    total,
    max: AXIS_MAX * axes.length,
    axes,
    metrics: { ...metrics },
  };
}

export function scoreImplementer(metrics = {}) {
  return scoreRole('implementer', metrics);
}

export function scoreReviewer(metrics = {}) {
  return scoreRole('reviewer', metrics);
}

export function scoreVerifier(metrics = {}) {
  return scoreRole('verifier', metrics);
}

function emptyMetrics(role) {
  const out = {};
  for (const key of ROLE_COUNT_FIELDS[role]) out[key] = 0;
  if (role === 'verifier') {
    out.realism = 'none';
    out.false_completion = false;
  }
  return out;
}

function mergeAgentMetrics(role, events) {
  const merged = emptyMetrics(role);
  let hasRealism = false;
  let bestRealismScore = Number.POSITIVE_INFINITY;
  let bestRealism = 'none';

  for (const event of events) {
    for (const key of ROLE_COUNT_FIELDS[role]) {
      // minutes_spent は Wave 横断で合算すると誤減点になるため、最悪（最大）値を代表にする。
      if (role === 'verifier' && key === 'minutes_spent') {
        merged.minutes_spent = Math.max(merged.minutes_spent, num(event.minutes_spent));
        continue;
      }
      merged[key] += num(event[key]);
    }
    if (role === 'verifier') {
      if (event.false_completion === true) merged.false_completion = true;
      if (event.realism !== undefined) {
        const score = realismScore(event.realism);
        // 複数イベントがあるときは最悪（低い）リアル度を代表値にする。
        if (!hasRealism || score < bestRealismScore) {
          hasRealism = true;
          bestRealismScore = score;
          bestRealism = event.realism;
        }
      }
    }
  }

  if (role === 'verifier' && hasRealism) merged.realism = bestRealism;
  return merged;
}

function excludedFromRecord(record) {
  return {
    ts: record.ts ?? null,
    project_id: record.project_id ?? null,
    role: record.event_type === 'role_metrics' ? (record.role ?? null) : null,
    blame: record.blame,
    reason: record.blame_reason ?? record.note ?? null,
    evidence_ref: record.evidence_ref ?? null,
  };
}

/**
 * role_metrics / outcome レコードから 3役の通信簿と冤罪除外ログを組み立てる。
 * blame !== "agent" の role_metrics は減点に使わず excluded_logs へ。
 * outcome の blame !== "agent" も excluded_logs に含める。
 */
export function scoreRecords(records) {
  const byRole = {
    implementer: [],
    reviewer: [],
    verifier: [],
  };
  const excluded_logs = [];

  for (const record of Array.isArray(records) ? records : []) {
    if (record.event_type === 'outcome' && record.blame && record.blame !== 'agent') {
      excluded_logs.push(excludedFromRecord(record));
      continue;
    }
    if (record.event_type !== 'role_metrics') continue;
    if (!ROLES.includes(record.role)) continue;
    if (record.blame && record.blame !== 'agent') {
      excluded_logs.push(excludedFromRecord(record));
      continue;
    }
    byRole[record.role].push(record);
  }

  const roles = {};
  for (const role of ROLES) {
    const metrics = mergeAgentMetrics(role, byRole[role]);
    const scored = scoreRole(role, metrics);
    roles[role] = {
      ...scored,
      event_count: byRole[role].length,
    };
  }

  return {
    rubric_version: RUBRIC_VERSION,
    roles,
    excluded_logs,
  };
}
