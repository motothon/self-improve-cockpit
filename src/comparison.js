/**
 * 条件比較（condition_run）の純粋集計エンジン。
 * 未計測フィールドは null のまま保持し、0 埋めしない。
 * report_evidence は生データ原本のまま保持し、reportRubricId で再評価する。
 */

import {
  DEFAULT_REPORT_RUBRIC_ID,
  evaluateReportEvidence,
  listReportRubrics,
  resolveReportRubricId,
} from './report-rubric.js';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function numOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 0 以上の整数のみ。省略・null・負数・小数は未計測扱い（0 埋めしない）。 */
function nonNegIntOrNull(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * hygiene.compaction_count ?? event.compaction_count ?? null。
 * 有効値は 0 以上の整数のみ（不正型は未計測 null。0 埋めしない）。
 */
export function resolveCompactionCount(event) {
  if (!event || typeof event !== 'object') return null;
  const hygiene =
    event.hygiene && typeof event.hygiene === 'object' && !Array.isArray(event.hygiene)
      ? event.hygiene
      : null;
  const raw = (hygiene ? hygiene.compaction_count : undefined) ?? event.compaction_count ?? null;
  if (raw === null) return null;
  return nonNegIntOrNull(raw);
}

function boolOrNull(value) {
  return typeof value === 'boolean' ? value : null;
}

function stringOrNull(value) {
  return typeof value === 'string' ? value : null;
}

function copyStringArray(value) {
  return Array.isArray(value) ? value.map((item) => String(item)) : null;
}

/**
 * 倍率: ベースが 0 / null / 非有限、または現在値が非有限のときは Infinity/NaN/0 にせず null。
 */
export function safeRatio(curr, base) {
  return Number.isFinite(curr) && Number.isFinite(base) && base > 0
    ? Math.round((curr / base) * 100) / 100
    : null;
}

function delta(curr, base) {
  if (curr == null || base == null) return null;
  const value = Math.round((curr - base) * 100) / 100;
  return Object.is(value, -0) ? 0 : value;
}

function resolveBenchmarkId(record) {
  if (typeof record.benchmark_id === 'string' && record.benchmark_id.trim() !== '') {
    return record.benchmark_id;
  }
  if (typeof record.benchmark === 'string' && record.benchmark.trim() !== '') {
    return record.benchmark;
  }
  if (typeof record.project_id === 'string' && record.project_id.trim() !== '') {
    return record.project_id;
  }
  return null;
}

function isBaseLikeName(value) {
  return value === 'base' || value === 'baseline' || (typeof value === 'string' && value.endsWith('-base'));
}

function tsValue(ts) {
  const t = Date.parse(ts ?? '');
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * 同一 benchmark_id × condition_id は最新 ts を採用。入力はミューテートしない。
 */
function latestByCondition(events) {
  const map = new Map();
  for (const event of events) {
    const id = event.condition_id;
    if (typeof id !== 'string' || id.trim() === '') continue;
    const prev = map.get(id);
    if (!prev || tsValue(event.ts) >= tsValue(prev.ts)) {
      map.set(id, event);
    }
  }
  return [...map.values()];
}

function selectBaseline(conditions) {
  const flagged = conditions.find((c) => c.is_baseline === true);
  if (flagged) return flagged;
  const named = conditions.find(
    (c) => isBaseLikeName(c.condition_id) || isBaseLikeName(c.preset),
  );
  return named ?? null;
}

function computePassRate(quality) {
  if (!quality || typeof quality !== 'object') return null;
  const explicit = numOrNull(quality.pass_rate);
  if (explicit != null) return explicit;
  const f2pTotal = numOrNull(quality.f2p_total);
  const p2pTotal = numOrNull(quality.p2p_total);
  const f2pPassed = numOrNull(quality.f2p_passed);
  const p2pPassed = numOrNull(quality.p2p_passed);
  // total がある側は passed も計測済みであること（未計測を 0 埋めしない）
  if (f2pTotal == null && p2pTotal == null) return null;
  if (f2pTotal != null && f2pPassed == null) return null;
  if (p2pTotal != null && p2pPassed == null) return null;
  const ft = f2pTotal ?? 0;
  const pt = p2pTotal ?? 0;
  if (ft + pt <= 0) return null;
  const fp = f2pTotal != null ? f2pPassed : 0;
  const pp = p2pTotal != null ? p2pPassed : 0;
  return Math.round(((fp + pp) / (ft + pt)) * 1000) / 10;
}

export function trustFromQuality(coverage, mutation, independent) {
  if (coverage == null && mutation == null && independent == null) {
    return { trust_level: 'unmeasured', trust_label: '未計測' };
  }
  if (
    independent === true &&
    coverage != null &&
    coverage >= 80 &&
    mutation != null &&
    mutation >= 80
  ) {
    return { trust_level: 'high', trust_label: '高信頼' };
  }
  if (
    independent === true ||
    (coverage != null && coverage >= 60) ||
    (mutation != null && mutation >= 60)
  ) {
    return { trust_level: 'medium', trust_label: '中' };
  }
  return { trust_level: 'low', trust_label: '要確認' };
}

function normalizeQuality(raw) {
  const q = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const coverage = q ? numOrNull(q.diff_branch_coverage) : null;
  const mutation = q ? numOrNull(q.diff_mutation_score) : null;
  const independent = q ? boolOrNull(q.independent_verification) : null;
  const trust = trustFromQuality(coverage, mutation, independent);
  return {
    f2p_passed: q ? numOrNull(q.f2p_passed) : null,
    f2p_total: q ? numOrNull(q.f2p_total) : null,
    p2p_passed: q ? numOrNull(q.p2p_passed) : null,
    p2p_total: q ? numOrNull(q.p2p_total) : null,
    pass_rate: computePassRate(q),
    failure_details: q ? copyStringArray(q.failure_details) ?? [] : [],
    diff_branch_coverage: coverage,
    diff_mutation_score: mutation,
    independent_verification: independent,
    independent_verification_note: q ? stringOrNull(q.independent_verification_note) : null,
    trust_level: trust.trust_level,
    trust_label: trust.trust_label,
  };
}

function normalizeCost(raw) {
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  return {
    duration_sec: c ? numOrNull(c.duration_sec) : null,
    tokens_total: c ? numOrNull(c.tokens_total) : null,
    cost_usd: c ? numOrNull(c.cost_usd) : null,
    subagent_count: c ? numOrNull(c.subagent_count) : null,
  };
}

function normalizeHygiene(raw, compactionCount = null) {
  const h = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const unwantedFiles = h ? copyStringArray(h.unwanted_files) : null;
  const warnings = h ? copyStringArray(h.warnings) : null;
  let unwantedCount = h ? numOrNull(h.unwanted_files_count) : null;
  if (unwantedCount == null && unwantedFiles != null) unwantedCount = unwantedFiles.length;
  let warningCount = h ? numOrNull(h.warning_count) : null;
  if (warningCount == null && warnings != null) warningCount = warnings.length;
  const compaction_count = nonNegIntOrNull(compactionCount);
  return {
    unwanted_files_count: unwantedCount,
    unwanted_files: unwantedFiles ?? [],
    changed_files_count: h ? numOrNull(h.changed_files_count) : null,
    changed_lines_added: h ? numOrNull(h.changed_lines_added) : null,
    changed_lines_deleted: h ? numOrNull(h.changed_lines_deleted) : null,
    warning_count: warningCount,
    warnings: warnings ?? [],
    compaction_count,
    compaction_warning: compaction_count !== null && compaction_count >= 1,
  };
}

function normalizeTreatment(raw) {
  const t = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const activations = asArray(t?.activations).map((item) => ({
    kind: stringOrNull(item?.kind),
    name: stringOrNull(item?.name),
    count: numOrNull(item?.count) ?? 0,
    phases: Array.isArray(item?.phases) ? item.phases.map((p) => String(p)) : [],
  }));
  const unfired = activations.filter((a) => a.count === 0 && a.name);
  const fired = activations.filter((a) => a.count > 0);
  return {
    activations,
    fired_count: fired.length,
    unfired_count: unfired.length,
    unfired_names: unfired.map((a) => a.name),
  };
}

function formatSigned(value, suffix = '') {
  if (value > 0) return `+${value}${suffix}`;
  return `${value}${suffix}`;
}

function buildSummaryPoints({ isBaseline, hasBaseline, verdict, diff, costRatios, hygiene }) {
  if (isBaseline) {
    const basePoints = ['ベースライン（素モデル）'];
    if (hygiene?.compaction_count != null && hygiene.compaction_count >= 1) {
      basePoints.push(
        `自動コンパクション ${hygiene.compaction_count} 回（注意：指示精度低下リスク）`,
      );
    }
    return basePoints;
  }
  if (!hasBaseline) return ['ベースライン未設定のため比較不可'];

  const points = [];
  if (diff.pass_rate_delta != null && diff.pass_rate_delta !== 0) {
    points.push(`合格率 ${formatSigned(diff.pass_rate_delta, 'pt')}`);
  }
  if (diff.diff_branch_coverage_delta != null && diff.diff_branch_coverage_delta !== 0) {
    points.push(`分岐カバレッジ ${formatSigned(diff.diff_branch_coverage_delta, 'pt')}`);
  }
  if (diff.diff_mutation_score_delta != null && diff.diff_mutation_score_delta !== 0) {
    points.push(`変異スコア ${formatSigned(diff.diff_mutation_score_delta, 'pt')}`);
  }
  if (diff.unwanted_files_delta != null && diff.unwanted_files_delta !== 0) {
    points.push(
      diff.unwanted_files_delta > 0
        ? `不要ファイル +${diff.unwanted_files_delta} 件`
        : `不要ファイル ${diff.unwanted_files_delta} 件`,
    );
  }
  if (diff.warning_delta != null && diff.warning_delta !== 0) {
    points.push(
      diff.warning_delta > 0
        ? `警告 +${diff.warning_delta} 件`
        : `警告 ${diff.warning_delta} 件`,
    );
  }
  if (hygiene?.compaction_count != null && hygiene.compaction_count >= 1) {
    points.push(
      `自動コンパクション ${hygiene.compaction_count} 回（注意：指示精度低下リスク）`,
    );
  }
  if (diff.report_quality_delta != null && diff.report_quality_delta !== 0) {
    points.push(`報告品質 ${formatSigned(diff.report_quality_delta, 'pt')}`);
  }
  if (costRatios.duration != null) points.push(`所要時間 ${costRatios.duration}x`);
  if (costRatios.tokens != null) points.push(`トークン ${costRatios.tokens}x`);
  if (costRatios.subagents != null) points.push(`サブエージェント ${costRatios.subagents}x`);

  if (points.length === 0) {
    if (verdict === 'neutral') return ['素モデル比で変化なし'];
    if (verdict === 'unmeasured') return ['比較可能指標が未計測'];
  }
  return points;
}

function buildDiffVsBase({
  isBaseline,
  hasBaseline,
  quality,
  hygiene,
  baseQuality,
  baseHygiene,
  costRatios,
  reportQuality,
  baseReportQuality,
}) {
  if (!hasBaseline) {
    return {
      verdict: 'unmeasured',
      pass_rate_delta: null,
      f2p_delta: null,
      diff_branch_coverage_delta: null,
      diff_mutation_score_delta: null,
      duration_ratio: null,
      tokens_ratio: null,
      subagent_ratio: null,
      unwanted_files_delta: null,
      warning_delta: null,
      compaction_delta: null,
      report_quality_delta: null,
      summary_points: buildSummaryPoints({
        isBaseline: false,
        hasBaseline: false,
        verdict: 'unmeasured',
        diff: {},
        costRatios: { duration: null, tokens: null, subagents: null },
        hygiene,
      }),
    };
  }

  const pass_rate_delta = delta(quality.pass_rate, baseQuality.pass_rate);
  const f2p_delta = delta(quality.f2p_passed, baseQuality.f2p_passed);
  const diff_branch_coverage_delta = delta(
    quality.diff_branch_coverage,
    baseQuality.diff_branch_coverage,
  );
  const diff_mutation_score_delta = delta(
    quality.diff_mutation_score,
    baseQuality.diff_mutation_score,
  );
  const unwanted_files_delta = delta(hygiene.unwanted_files_count, baseHygiene.unwanted_files_count);
  const warning_delta = delta(hygiene.warning_count, baseHygiene.warning_count);
  const compaction_delta = delta(hygiene.compaction_count, baseHygiene.compaction_count);
  const report_quality_delta = delta(
    reportQuality?.score_pct ?? null,
    baseReportQuality?.score_pct ?? null,
  );

  const diff = {
    pass_rate_delta,
    f2p_delta,
    diff_branch_coverage_delta,
    diff_mutation_score_delta,
    unwanted_files_delta,
    warning_delta,
    compaction_delta,
    report_quality_delta,
  };

  let verdict;
  if (isBaseline) {
    verdict = 'baseline';
  } else {
    const comparable = [
      { value: pass_rate_delta, better: 'up' },
      { value: diff_mutation_score_delta, better: 'up' },
      { value: diff_branch_coverage_delta, better: 'up' },
      { value: report_quality_delta, better: 'up' },
      { value: unwanted_files_delta, better: 'down' },
      { value: warning_delta, better: 'down' },
      { value: compaction_delta, better: 'down' },
    ].filter((m) => m.value != null);
    if (comparable.length === 0) {
      verdict = 'unmeasured';
    } else {
      let improved = false;
      let regressed = false;
      for (const m of comparable) {
        if (m.value === 0) continue;
        if (m.better === 'up') {
          if (m.value > 0) improved = true;
          else regressed = true;
        } else if (m.value < 0) {
          improved = true;
        } else {
          regressed = true;
        }
      }
      if (improved && regressed) verdict = 'mixed';
      else if (improved) verdict = 'improved';
      else if (regressed) verdict = 'regressed';
      else verdict = 'neutral';
    }
  }

  return {
    verdict,
    pass_rate_delta,
    f2p_delta,
    diff_branch_coverage_delta,
    diff_mutation_score_delta,
    duration_ratio: costRatios.duration,
    tokens_ratio: costRatios.tokens,
    subagent_ratio: costRatios.subagents,
    unwanted_files_delta,
    warning_delta,
    compaction_delta,
    report_quality_delta,
    summary_points: buildSummaryPoints({
      isBaseline,
      hasBaseline: true,
      verdict,
      diff,
      costRatios,
      hygiene,
    }),
  };
}

function buildConditionRow(event, baseline, reportRubricId) {
  const quality = normalizeQuality(event.quality);
  const costCore = normalizeCost(event.cost);
  const hygiene = normalizeHygiene(event.hygiene, resolveCompactionCount(event));
  const treatment = normalizeTreatment(event.treatment);
  const report_quality = evaluateReportEvidence(event.report_evidence, reportRubricId);

  const hasBaseline = baseline != null;
  const isBaseline = hasBaseline && event.condition_id === baseline.condition_id;
  const baseQuality = hasBaseline ? normalizeQuality(baseline.quality) : null;
  const baseCost = hasBaseline ? normalizeCost(baseline.cost) : null;
  const baseHygiene = hasBaseline
    ? normalizeHygiene(baseline.hygiene, resolveCompactionCount(baseline))
    : null;
  const baseReportQuality = hasBaseline
    ? evaluateReportEvidence(baseline.report_evidence, reportRubricId)
    : null;

  const costRatios = {
    duration: hasBaseline ? safeRatio(costCore.duration_sec, baseCost.duration_sec) : null,
    tokens: hasBaseline ? safeRatio(costCore.tokens_total, baseCost.tokens_total) : null,
    subagents: hasBaseline ? safeRatio(costCore.subagent_count, baseCost.subagent_count) : null,
  };

  return {
    condition_id: event.condition_id,
    ts: event.ts ?? null,
    project_id: event.project_id ?? null,
    wave_id: event.wave_id ?? null,
    category: event.category ?? null,
    model_version: event.model_version ?? null,
    preset: stringOrNull(event.preset),
    is_baseline: isBaseline,
    quality,
    cost: {
      ...costCore,
      ratio_vs_base: costRatios,
    },
    hygiene,
    treatment,
    report_quality,
    diff_vs_base: buildDiffVsBase({
      isBaseline,
      hasBaseline,
      quality,
      hygiene,
      baseQuality,
      baseHygiene,
      costRatios,
      reportQuality: report_quality,
      baseReportQuality,
    }),
  };
}

/**
 * condition_run レコードから条件比較ダッシュボード用データを組み立てる。
 * 入力配列は変更しない。該当イベントが無ければ groups: []。
 * reportRubricId は未知 ID のとき既定ルールへ安全フォールバックする。
 */
export function buildConditionComparison(records, options = {}) {
  const activeRubric = resolveReportRubricId(
    options.reportRubricId ?? options.report_rubric ?? DEFAULT_REPORT_RUBRIC_ID,
  );
  const events = asArray(records).filter((r) => r && r.event_type === 'condition_run');
  const byBenchmark = new Map();
  for (const event of events) {
    const benchmarkId = resolveBenchmarkId(event);
    if (!benchmarkId) continue;
    if (!byBenchmark.has(benchmarkId)) byBenchmark.set(benchmarkId, []);
    byBenchmark.get(benchmarkId).push(event);
  }

  const groups = [...byBenchmark.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([benchmark_id, groupEvents]) => {
      const conditionsRaw = latestByCondition(groupEvents);
      const baseline = selectBaseline(conditionsRaw);
      const conditions = conditionsRaw
        .map((event) => buildConditionRow(event, baseline, activeRubric))
        .sort((a, b) => {
          if (a.is_baseline !== b.is_baseline) return a.is_baseline ? -1 : 1;
          return String(a.condition_id).localeCompare(String(b.condition_id));
        });
      const projectIds = [
        ...new Set(conditions.map((c) => c.project_id).filter(Boolean)),
      ].sort();
      return {
        benchmark_id,
        project_ids: projectIds,
        baseline_condition_id: baseline?.condition_id ?? null,
        conditions,
      };
    });

  return {
    groups,
    active_report_rubric: activeRubric,
    available_report_rubrics: listReportRubrics(),
  };
}
