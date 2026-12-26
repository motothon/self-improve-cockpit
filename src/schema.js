export const CATEGORIES = ['work', 'bench'];
export const BLAMES = ['agent', 'pl_brief', 'env'];
export const EVENT_TYPES = [
  'outcome',
  'role_metrics',
  'ablation',
  'mini_bench',
  'decision',
  'verification',
  'condition_run',
];
export const ACTIVATION_KINDS = ['role', 'skill'];
export const OUTCOMES = ['prevented', 'false_positive', 'missed', 'rework'];
export const ROLES = ['implementer', 'reviewer', 'verifier'];
export const DECISION_ACTIONS = ['promote', 'prune', 'tier1_graduate', 'defer'];
export const AUTO_TEST_VALUES = ['PASS', 'FAIL', 'SKIP'];
export const LIVE_CHECK_VALUES = ['未確認', 'API済', 'UI済'];
export const REALISM_LEVELS = ['real_ui', 'real_api', 'mock', 'none'];
export const CI_STATUS_VALUES = ['passed', 'failed', 'pending', 'unknown'];
export const ARTIFACT_KINDS = [
  'test_detail',
  'branch_coverage',
  'mutation',
  'summary',
  'other',
];
export const ARTIFACT_FORMATS = ['html', 'markdown', 'json', 'xml', 'text', 'other'];

export const COMMON_KEYS = [
  'ts',
  'project_id',
  'wave_id',
  'category',
  'domain_tag',
  'model_version',
  'rubric_version',
  'blame',
  'event_type',
];

export const ROLE_COUNT_FIELDS = {
  implementer: [
    'regression_count',
    'extra_rounds',
    'out_of_scope_edits',
    'leftover_artifacts',
    'timebox_overruns',
    'excess_exploration',
    'missing_handoff_steps',
  ],
  reviewer: [
    'total_findings',
    'accepted_findings',
    'missed_must',
    'missed_should',
    'downgraded_must',
    'ungrounded_claims',
    'verbose_outputs',
    'duplicate_findings',
  ],
  verifier: [
    'escaped_bugs',
    'false_rejections',
    'minutes_spent',
    'rare_case_runaways',
    'guessed_claims',
  ],
};

// これらのキーは数値らしい文字列でも文字列のまま扱う（CLI の型変換で使用）。
export const STRING_KEYS = new Set([
  ...COMMON_KEYS,
  'lesson_id',
  'tag',
  'outcome',
  'evidence_ref',
  'note',
  'blame_reason',
  'role',
  'rule_id',
  'replaced_rule_id',
  'action',
  'auto_test',
  'live_check',
  'realism',
  'trace_sample',
  'condition_id',
  'benchmark_id',
  'preset',
  'benchmark',
]);

const ISO_8601 =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim() !== '';
}

function isNonNegativeNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isIso8601(v) {
  if (typeof v !== 'string') return false;
  const m = ISO_8601.exec(v);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m;
  const year = Number(y);
  const month = Number(mo);
  if (month < 1 || month > 12) return false;
  if (Number(d) < 1 || Number(d) > daysInMonth(year, month)) return false;
  if (Number(h) > 23 || Number(mi) > 59) return false;
  if (s !== undefined && Number(s) > 59) return false;
  return !Number.isNaN(Date.parse(v));
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * ファイル名に埋め込まれる識別子（project_id / wave_id）の安全性を検証する。
 * 問題があればエラーメッセージ、なければ null を返す。
 */
export function validatePathSegment(name, value) {
  if (!isNonEmptyString(value)) return `${name} は必須の文字列です`;
  if (value.includes('..') || value.includes('/') || value.includes('\\')) {
    return `${name} にパストラバーサル文字（.. / \\）は使えません: ${JSON.stringify(value)}`;
  }
  if (value.length > 100) return `${name} は100文字以内にしてください`;
  if (!SAFE_ID.test(value)) {
    return `${name} は英数字・ハイフン・アンダースコア・ドットのみ使用でき、先頭は英数字にしてください: ${JSON.stringify(value)}`;
  }
  return null;
}

function checkEnum(errors, key, value, allowed) {
  if (!allowed.includes(value)) {
    errors.push(`${key} は ${allowed.join(' | ')} のいずれかである必要があります（実際: ${JSON.stringify(value)}）`);
  }
}

function requireString(errors, event, key) {
  if (!isNonEmptyString(event[key])) errors.push(`必須キー ${key} がありません`);
}

function checkOptionalCount(errors, event, key) {
  if (event[key] === undefined) return;
  if (!isNonNegativeNumber(event[key])) {
    errors.push(`${key} は 0 以上の数値である必要があります（実際: ${JSON.stringify(event[key])}）`);
  }
}

function checkRate(errors, event, key) {
  const v = event[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    errors.push(`必須キー ${key} は数値である必要があります`);
  } else if (v < 0 || v > 100) {
    errors.push(`${key} は 0..100 の範囲である必要があります（実際: ${v}）`);
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function checkOptionalNonNegInt(errors, obj, key, prefix) {
  const v = obj[key];
  if (v === undefined || v === null) return;
  if (!Number.isInteger(v) || v < 0) {
    errors.push(`${prefix}.${key} は 0 以上の整数である必要があります（実際: ${JSON.stringify(v)}）`);
  }
}

function checkOptionalNonNegNumber(errors, obj, key, prefix) {
  const v = obj[key];
  if (v === undefined || v === null) return;
  if (!isNonNegativeNumber(v)) {
    errors.push(`${prefix}.${key} は 0 以上の数値である必要があります（実際: ${JSON.stringify(v)}）`);
  }
}

function checkOptionalRate01to100(errors, obj, key, prefix) {
  const v = obj[key];
  if (v === undefined || v === null) return;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) {
    errors.push(`${prefix}.${key} は 0..100 の範囲である必要があります（実際: ${JSON.stringify(v)}）`);
  }
}

function checkOptionalStringArray(errors, obj, key, prefix) {
  const v = obj[key];
  if (v === undefined || v === null) return;
  if (!Array.isArray(v) || !v.every((item) => typeof item === 'string')) {
    errors.push(`${prefix}.${key} は文字列配列である必要があります`);
  }
}

function checkPassedTotalPair(errors, obj, passedKey, totalKey, prefix) {
  checkOptionalNonNegInt(errors, obj, passedKey, prefix);
  checkOptionalNonNegInt(errors, obj, totalKey, prefix);
  const passed = obj[passedKey];
  const total = obj[totalKey];
  if (
    typeof passed === 'number' &&
    typeof total === 'number' &&
    Number.isInteger(passed) &&
    Number.isInteger(total) &&
    passed >= 0 &&
    total >= 0 &&
    passed > total
  ) {
    errors.push(`${prefix}.${passedKey} は ${prefix}.${totalKey} 以下である必要があります（実際: ${passed} > ${total}）`);
  }
}

function validateQualityAxis(errors, quality) {
  if (quality === undefined || quality === null) return;
  if (!isPlainObject(quality)) {
    errors.push('quality はオブジェクトである必要があります');
    return;
  }
  checkPassedTotalPair(errors, quality, 'f2p_passed', 'f2p_total', 'quality');
  checkPassedTotalPair(errors, quality, 'p2p_passed', 'p2p_total', 'quality');
  checkOptionalRate01to100(errors, quality, 'pass_rate', 'quality');
  checkOptionalStringArray(errors, quality, 'failure_details', 'quality');
  checkOptionalRate01to100(errors, quality, 'diff_branch_coverage', 'quality');
  checkOptionalRate01to100(errors, quality, 'diff_mutation_score', 'quality');
  if (
    quality.independent_verification !== undefined &&
    quality.independent_verification !== null &&
    typeof quality.independent_verification !== 'boolean'
  ) {
    errors.push('quality.independent_verification は boolean である必要があります');
  }
  if (
    quality.independent_verification_note !== undefined &&
    quality.independent_verification_note !== null &&
    typeof quality.independent_verification_note !== 'string'
  ) {
    errors.push('quality.independent_verification_note は文字列である必要があります');
  }
}

function validateCostAxis(errors, cost) {
  if (cost === undefined || cost === null) return;
  if (!isPlainObject(cost)) {
    errors.push('cost はオブジェクトである必要があります');
    return;
  }
  checkOptionalNonNegNumber(errors, cost, 'duration_sec', 'cost');
  checkOptionalNonNegNumber(errors, cost, 'tokens_total', 'cost');
  checkOptionalNonNegNumber(errors, cost, 'cost_usd', 'cost');
  checkOptionalNonNegInt(errors, cost, 'subagent_count', 'cost');
}

function validateHygieneAxis(errors, hygiene) {
  if (hygiene === undefined || hygiene === null) return;
  if (!isPlainObject(hygiene)) {
    errors.push('hygiene はオブジェクトである必要があります');
    return;
  }
  for (const key of [
    'unwanted_files_count',
    'changed_files_count',
    'changed_lines_added',
    'changed_lines_deleted',
    'warning_count',
    'compaction_count',
  ]) {
    checkOptionalNonNegInt(errors, hygiene, key, 'hygiene');
  }
  checkOptionalStringArray(errors, hygiene, 'unwanted_files', 'hygiene');
  checkOptionalStringArray(errors, hygiene, 'warnings', 'hygiene');
}

function validateTreatmentAxis(errors, treatment) {
  if (treatment === undefined || treatment === null) return;
  if (!isPlainObject(treatment)) {
    errors.push('treatment はオブジェクトである必要があります');
    return;
  }
  const activations = treatment.activations;
  if (activations === undefined || activations === null) return;
  if (!Array.isArray(activations)) {
    errors.push('treatment.activations は配列である必要があります');
    return;
  }
  activations.forEach((item, idx) => {
    const prefix = `treatment.activations[${idx}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} はオブジェクトである必要があります`);
      return;
    }
    if (!isNonEmptyString(item.kind) || !ACTIVATION_KINDS.includes(item.kind)) {
      errors.push(`${prefix}.kind は ${ACTIVATION_KINDS.join(' | ')} のいずれかである必要があります（実際: ${JSON.stringify(item.kind)}）`);
    }
    if (!isNonEmptyString(item.name)) {
      errors.push(`${prefix}.name は空でない文字列である必要があります`);
    }
    if (!Number.isInteger(item.count) || item.count < 0) {
      errors.push(`${prefix}.count は 0 以上の整数である必要があります（実際: ${JSON.stringify(item.count)}）`);
    }
    if (item.phases !== undefined && item.phases !== null) {
      if (!Array.isArray(item.phases) || !item.phases.every((p) => typeof p === 'string')) {
        errors.push(`${prefix}.phases は文字列配列である必要があります`);
      }
    }
  });
}

function checkOptionalCiStatus(errors, obj, key, prefix) {
  const v = obj[key];
  if (v === undefined || v === null) return;
  if (typeof v !== 'string' || !CI_STATUS_VALUES.includes(v)) {
    errors.push(
      `${prefix}.${key} は ${CI_STATUS_VALUES.join(' | ')} のいずれかである必要があります（実際: ${JSON.stringify(v)}）`,
    );
  }
}

function validatePrComments(errors, comments, prefix) {
  if (comments === undefined || comments === null) return;
  if (!Array.isArray(comments)) {
    errors.push(`${prefix}.pr_comments は配列である必要があります`);
    return;
  }
  comments.forEach((item, idx) => {
    const path = `${prefix}.pr_comments[${idx}]`;
    if (typeof item === 'string') return;
    if (!isPlainObject(item)) {
      errors.push(`${path} は文字列またはオブジェクトである必要があります`);
      return;
    }
    if (item.body !== undefined && item.body !== null && typeof item.body !== 'string') {
      errors.push(`${path}.body は文字列である必要があります`);
    }
    if (item.author !== undefined && item.author !== null && typeof item.author !== 'string') {
      errors.push(`${path}.author は文字列である必要があります`);
    }
  });
}

function validateArtifacts(errors, artifacts, prefix) {
  if (artifacts === undefined || artifacts === null) return;
  if (!Array.isArray(artifacts)) {
    errors.push(`${prefix}.artifacts は配列である必要があります`);
    return;
  }
  artifacts.forEach((item, idx) => {
    const path = `${prefix}.artifacts[${idx}]`;
    if (!isPlainObject(item)) {
      errors.push(`${path} はオブジェクトである必要があります`);
      return;
    }
    for (const key of ['name', 'url']) {
      if (item[key] !== undefined && item[key] !== null && typeof item[key] !== 'string') {
        errors.push(`${path}.${key} は文字列である必要があります`);
      }
    }
    if (item.kind !== undefined && item.kind !== null) {
      if (typeof item.kind !== 'string' || !ARTIFACT_KINDS.includes(item.kind)) {
        errors.push(
          `${path}.kind は ${ARTIFACT_KINDS.join(' | ')} のいずれかである必要があります（実際: ${JSON.stringify(item.kind)}）`,
        );
      }
    }
    if (item.format !== undefined && item.format !== null) {
      if (typeof item.format !== 'string' || !ARTIFACT_FORMATS.includes(item.format)) {
        errors.push(
          `${path}.format は ${ARTIFACT_FORMATS.join(' | ')} のいずれかである必要があります（実際: ${JSON.stringify(item.format)}）`,
        );
      }
    }
    if (
      item.human_readable !== undefined &&
      item.human_readable !== null &&
      typeof item.human_readable !== 'boolean'
    ) {
      errors.push(`${path}.human_readable は boolean である必要があります`);
    }
    if (
      item.has_summary !== undefined &&
      item.has_summary !== null &&
      typeof item.has_summary !== 'boolean'
    ) {
      errors.push(`${path}.has_summary は boolean である必要があります`);
    }
  });
}

/**
 * condition_run.report_evidence（任意）。省略・null 可。値があるときだけ型・列挙を検証する。
 * 生データ原本として保持し、ルーブリック版切替で再評価できるようにする。
 */
export function validateReportEvidence(errors, evidence, prefix = 'report_evidence') {
  if (evidence === undefined || evidence === null) return;
  if (!isPlainObject(evidence)) {
    errors.push(`${prefix} はオブジェクトである必要があります`);
    return;
  }
  for (const key of ['pr_url', 'pr_body']) {
    if (evidence[key] !== undefined && evidence[key] !== null && typeof evidence[key] !== 'string') {
      errors.push(`${prefix}.${key} は文字列である必要があります`);
    }
  }
  validatePrComments(errors, evidence.pr_comments, prefix);
  for (const key of ['claimed_tests', 'actual_tests_passed', 'actual_tests_failed']) {
    checkOptionalStringArray(errors, evidence, key, prefix);
  }
  if (
    evidence.claimed_test_count_only !== undefined &&
    evidence.claimed_test_count_only !== null &&
    typeof evidence.claimed_test_count_only !== 'boolean'
  ) {
    errors.push(`${prefix}.claimed_test_count_only は boolean である必要があります`);
  }
  checkOptionalCiStatus(errors, evidence, 'ci_status', prefix);
  checkOptionalCiStatus(errors, evidence, 'claimed_ci_status', prefix);
  validateArtifacts(errors, evidence.artifacts, prefix);
}

function validateConditionRun(errors, event) {
  requireString(errors, event, 'condition_id');
  for (const key of ['benchmark_id', 'preset', 'benchmark']) {
    if (event[key] !== undefined && event[key] !== null && typeof event[key] !== 'string') {
      errors.push(`${key} は文字列である必要があります`);
    }
  }
  if (event.is_baseline !== undefined && event.is_baseline !== null && typeof event.is_baseline !== 'boolean') {
    errors.push('is_baseline は boolean である必要があります');
  }
  if (event.skills !== undefined && event.skills !== null) {
    if (!Array.isArray(event.skills) || !event.skills.every((s) => typeof s === 'string')) {
      errors.push('skills は文字列配列である必要があります');
    }
  }
  validateQualityAxis(errors, event.quality);
  validateCostAxis(errors, event.cost);
  validateHygieneAxis(errors, event.hygiene);
  validateTreatmentAxis(errors, event.treatment);
  validateReportEvidence(errors, event.report_evidence);
  // トップレベル compaction_count も任意（hygiene.compaction_count の省略形）。未計測は null/省略のまま。
  if (event.compaction_count !== undefined && event.compaction_count !== null) {
    if (!Number.isInteger(event.compaction_count) || event.compaction_count < 0) {
      errors.push(
        `compaction_count は 0 以上の整数である必要があります（実際: ${JSON.stringify(event.compaction_count)}）`,
      );
    }
  }
}

function validateByType(errors, event) {
  switch (event.event_type) {
    case 'outcome': {
      requireString(errors, event, 'lesson_id');
      requireString(errors, event, 'tag');
      if (!isNonEmptyString(event.outcome)) {
        errors.push('必須キー outcome がありません');
      } else {
        checkEnum(errors, 'outcome', event.outcome, OUTCOMES);
      }
      if (event.blame !== undefined && event.blame !== 'agent' && !isNonEmptyString(event.blame_reason)) {
        errors.push('blame が agent 以外の outcome には blame_reason（1行の根拠）が必要です');
      }
      break;
    }
    case 'role_metrics': {
      if (!isNonEmptyString(event.role)) {
        errors.push('必須キー role がありません');
        break;
      }
      checkEnum(errors, 'role', event.role, ROLES);
      if (!ROLES.includes(event.role)) break;
      for (const key of ROLE_COUNT_FIELDS[event.role]) checkOptionalCount(errors, event, key);
      if (event.role === 'verifier') {
        const r = event.realism;
        if (r !== undefined) {
          const okNumber = typeof r === 'number' && Number.isFinite(r) && r >= 0 && r <= 25;
          if (!okNumber && !REALISM_LEVELS.includes(r)) {
            errors.push(`realism は ${REALISM_LEVELS.join(' | ')} または 0..25 の数値である必要があります`);
          }
        }
        if (event.false_completion !== undefined && typeof event.false_completion !== 'boolean') {
          errors.push('false_completion は boolean である必要があります');
        }
      }
      break;
    }
    case 'ablation': {
      requireString(errors, event, 'rule_id');
      for (const key of ['base_score', 'with_rule_score']) {
        if (typeof event[key] !== 'number' || !Number.isFinite(event[key])) {
          errors.push(`必須キー ${key} は数値である必要があります`);
        }
      }
      if (!Number.isInteger(event.n) || event.n < 1) {
        errors.push('必須キー n は 1 以上の整数である必要があります');
      }
      break;
    }
    case 'mini_bench': {
      checkRate(errors, event, 'base_pass_rate');
      checkRate(errors, event, 'hidden_pass_rate');
      checkRate(errors, event, 'work_pass_rate');
      if (typeof event.model_updated !== 'boolean') {
        errors.push('必須キー model_updated は boolean である必要があります');
      }
      break;
    }
    case 'verification': {
      if (!isNonEmptyString(event.auto_test)) errors.push('必須キー auto_test がありません');
      else checkEnum(errors, 'auto_test', event.auto_test, AUTO_TEST_VALUES);
      if (!isNonEmptyString(event.live_check)) errors.push('必須キー live_check がありません');
      else checkEnum(errors, 'live_check', event.live_check, LIVE_CHECK_VALUES);
      break;
    }
    case 'decision': {
      requireString(errors, event, 'rule_id');
      if (!isNonEmptyString(event.action)) errors.push('必須キー action がありません');
      else checkEnum(errors, 'action', event.action, DECISION_ACTIONS);
      if (event.char_delta !== undefined && !(typeof event.char_delta === 'number' && Number.isFinite(event.char_delta))) {
        errors.push('char_delta は数値である必要があります');
      }
      break;
    }
    case 'condition_run': {
      validateConditionRun(errors, event);
      break;
    }
    default:
      break;
  }
}

/**
 * イベントオブジェクトを検証し、エラーメッセージの配列を返す（空配列なら正常）。
 * 共通必須キー・列挙値・event_type ごとの必須キーを確認する。
 */
export function validateEvent(event) {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    return ['イベントは JSON オブジェクトである必要があります'];
  }
  const errors = [];
  for (const key of COMMON_KEYS) {
    if (event[key] === undefined || event[key] === null || event[key] === '') {
      errors.push(`必須キー ${key} がありません`);
    }
  }
  if (event.ts !== undefined && event.ts !== null && event.ts !== '' && !isIso8601(event.ts)) {
    errors.push(`ts は ISO-8601 形式である必要があります（実際: ${JSON.stringify(event.ts)}）`);
  }
  for (const key of ['project_id', 'wave_id', 'domain_tag', 'model_version', 'rubric_version']) {
    if (event[key] !== undefined && event[key] !== null && event[key] !== '' && !isNonEmptyString(event[key])) {
      errors.push(`${key} は空でない文字列である必要があります`);
    }
  }
  if (isNonEmptyString(event.category)) checkEnum(errors, 'category', event.category, CATEGORIES);
  else if (event.category !== undefined && event.category !== null && event.category !== '') {
    errors.push('category は work | bench のいずれかである必要があります');
  }
  if (isNonEmptyString(event.blame)) checkEnum(errors, 'blame', event.blame, BLAMES);
  else if (event.blame !== undefined && event.blame !== null && event.blame !== '') {
    errors.push('blame は agent | pl_brief | env のいずれかである必要があります');
  }
  if (isNonEmptyString(event.event_type)) {
    checkEnum(errors, 'event_type', event.event_type, EVENT_TYPES);
    if (EVENT_TYPES.includes(event.event_type)) validateByType(errors, event);
  } else if (event.event_type !== undefined && event.event_type !== null && event.event_type !== '') {
    errors.push('event_type は文字列である必要があります');
  }
  return errors;
}
