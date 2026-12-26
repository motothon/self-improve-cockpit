import { OUTCOMES, ROLES } from './schema.js';
import { buildConditionComparison } from './comparison.js';
import {
  DEFAULT_REPORT_RUBRIC_ID,
  isKnownReportRubricId,
  listReportRubrics,
  resolveReportRubricId,
} from './report-rubric.js';
import { scoreRecords } from './scoring.js';

export const DEFAULT_CHAR_LIMIT = 4000;

export const PLACEMENT = {
  PROMPT_REQUIRED: 'プロンプト必須',
  MECHANIZE: '仕組み化へ',
  BASE_PASS: '素で合格',
};

const MECHANIZE_HINT =
  /(テスト|CI|自動|仕組み|ゲート|lint|型チェック|フォーマット|スクリプト|パイプライン)/i;

const OVERKILL_THRESHOLDS = [
  { role: 'implementer', field: 'timebox_overruns', kind: 'timebox_overrun' },
  { role: 'implementer', field: 'excess_exploration', kind: 'excess_exploration' },
  { role: 'verifier', field: 'rare_case_runaways', kind: 'rare_case_runaway' },
  { role: 'verifier', field: 'minutes_spent', kind: 'minutes_over_budget', min: 16 },
];

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function copyWarnings(warnings) {
  return asArray(warnings).map((w) => ({ ...w }));
}

/**
 * 横断フィルタ。scope / project で絞り込む。入力配列は変更しない。
 */
export function filterRecords(records, { scope = 'all', project = null } = {}) {
  return asArray(records).filter((record) => {
    if (project && record.project_id !== project) return false;
    if (scope === 'work') return record.category === 'work';
    if (scope === 'bench') return record.category === 'bench';
    return true;
  });
}

function resolveBenchmarkProjectId(benchmark) {
  if (benchmark.project_id) return benchmark.project_id;
  if (benchmark.repo_name) return benchmark.repo_name;
  if (typeof benchmark.repo === 'string') {
    const parts = benchmark.repo.split(/[/\\]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : null;
  }
  return null;
}

/**
 * ベンチマークを project / scope で絞り込む。
 * scope が work|bench のときは、その category を持つ project_id のベンチマークだけ残す。
 */
export function filterBenchmarks(
  benchmarks,
  { scope = 'all', project = null, projectCategories = null } = {},
) {
  return asArray(benchmarks).filter((b) => {
    const id = resolveBenchmarkProjectId(b);
    if (project) {
      const matchesProject =
        id === project || (typeof b.repo === 'string' && b.repo.includes(project));
      if (!matchesProject) return false;
    }
    if (scope === 'all') return true;
    if (!(projectCategories instanceof Map) || !id) return false;
    const cats = projectCategories.get(id);
    return Boolean(cats && cats.has(scope));
  });
}

function buildProjectCategories(records) {
  const map = new Map();
  for (const record of asArray(records)) {
    if (!record.project_id || !record.category) continue;
    if (!map.has(record.project_id)) map.set(record.project_id, new Set());
    map.get(record.project_id).add(record.category);
  }
  return map;
}

function emptyOutcomeCounts() {
  return Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
}

function buildProjects(records) {
  const map = new Map();
  for (const record of records) {
    const id = record.project_id;
    if (!id) continue;
    if (!map.has(id)) {
      map.set(id, { id, categories: new Set(), record_count: 0, domains: new Set() });
    }
    const row = map.get(id);
    row.record_count += 1;
    if (record.category) row.categories.add(record.category);
    if (record.domain_tag) row.domains.add(record.domain_tag);
  }
  return [...map.values()]
    .map((row) => ({
      id: row.id,
      categories: [...row.categories].sort(),
      domains: [...row.domains].sort(),
      record_count: row.record_count,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function buildSummary(records, roleReport) {
  const outcome_counts = emptyOutcomeCounts();
  let latestModel = null;
  let latestTs = Number.NEGATIVE_INFINITY;
  for (const record of records) {
    if (record.event_type === 'outcome' && OUTCOMES.includes(record.outcome)) {
      outcome_counts[record.outcome] += 1;
    }
    if (record.model_version && record.ts) {
      const t = Date.parse(record.ts);
      if (!Number.isNaN(t) && t >= latestTs) {
        latestTs = t;
        latestModel = record.model_version;
      }
    }
  }
  const role_totals = {};
  for (const role of ROLES) {
    role_totals[role] = roleReport.roles[role]?.total ?? 0;
  }
  return {
    record_count: records.length,
    project_count: new Set(records.map((r) => r.project_id).filter(Boolean)).size,
    outcome_counts,
    role_totals,
    latest_model_version: latestModel,
  };
}

function buildVerificationBadges(records) {
  const counts = {
    auto_test: { PASS: 0, FAIL: 0, SKIP: 0 },
    live_check: { 未確認: 0, API済: 0, UI済: 0 },
  };
  let latest = null;
  for (const record of records) {
    if (record.event_type !== 'verification') continue;
    if (Object.hasOwn(counts.auto_test, record.auto_test)) counts.auto_test[record.auto_test] += 1;
    if (Object.hasOwn(counts.live_check, record.live_check)) counts.live_check[record.live_check] += 1;
    const t = Date.parse(record.ts ?? '');
    const prevT = Date.parse(latest?.ts ?? '');
    if (!latest || (!Number.isNaN(t) && (Number.isNaN(prevT) || t >= prevT))) {
      latest = record;
    }
  }
  return {
    auto_test: {
      value: latest?.auto_test ?? null,
      evidence_ref: latest?.evidence_ref ?? null,
      ts: latest?.ts ?? null,
      project_id: latest?.project_id ?? null,
      counts: { ...counts.auto_test },
    },
    live_check: {
      value: latest?.live_check ?? null,
      evidence_ref: latest?.evidence_ref ?? null,
      ts: latest?.ts ?? null,
      project_id: latest?.project_id ?? null,
      counts: { ...counts.live_check },
    },
  };
}

function buildOverkill(records) {
  const items = [];
  for (const record of records) {
    if (record.event_type !== 'role_metrics') continue;
    if (record.blame && record.blame !== 'agent') continue;
    for (const rule of OVERKILL_THRESHOLDS) {
      if (record.role !== rule.role) continue;
      const value = record[rule.field];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const min = rule.min ?? 1;
      if (value < min) continue;
      items.push({
        ts: record.ts ?? null,
        project_id: record.project_id ?? null,
        wave_id: record.wave_id ?? null,
        role: record.role,
        kind: rule.kind,
        field: rule.field,
        value,
      });
    }
  }
  items.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  return {
    count: items.length,
    items,
    flagged: items.length > 0,
  };
}

function buildBlameBreakdown(records) {
  const breakdown = { agent: 0, pl_brief: 0, env: 0 };
  for (const record of records) {
    if (Object.hasOwn(breakdown, record.blame)) breakdown[record.blame] += 1;
  }
  return breakdown;
}

function isFailureOutcome(record) {
  return (
    record.event_type === 'outcome' &&
    (record.outcome === 'missed' || record.outcome === 'rework') &&
    (!record.blame || record.blame === 'agent')
  );
}

function buildTopIssues(records) {
  const byLesson = new Map();
  for (const record of records) {
    if (!isFailureOutcome(record)) continue;
    const id = record.lesson_id ?? record.tag ?? 'unknown';
    if (!byLesson.has(id)) {
      byLesson.set(id, {
        lesson_id: record.lesson_id ?? null,
        tag: record.tag ?? null,
        count: 0,
        projects: new Set(),
        latest_note: null,
        latest_evidence_ref: null,
        latest_ts: null,
        outcomes: { missed: 0, rework: 0 },
      });
    }
    const row = byLesson.get(id);
    row.count += 1;
    if (record.project_id) row.projects.add(record.project_id);
    if (record.outcome === 'missed' || record.outcome === 'rework') row.outcomes[record.outcome] += 1;
    if (record.tag) row.tag = record.tag;
    const t = Date.parse(record.ts ?? '');
    const prev = Date.parse(row.latest_ts ?? '');
    if (!row.latest_ts || (!Number.isNaN(t) && (Number.isNaN(prev) || t >= prev))) {
      row.latest_ts = record.ts ?? null;
      row.latest_note = record.note ?? null;
      row.latest_evidence_ref = record.evidence_ref ?? null;
    }
  }

  return [...byLesson.values()]
    .map((row) => ({
      lesson_id: row.lesson_id,
      tag: row.tag,
      count: row.count,
      projects: [...row.projects].sort(),
      project_count: row.projects.size,
      outcomes: row.outcomes,
      note: row.latest_note,
      evidence_ref: row.latest_evidence_ref,
      ts: row.latest_ts,
    }))
    .sort((a, b) => b.count - a.count || b.project_count - a.project_count || String(a.lesson_id).localeCompare(String(b.lesson_id)))
    .slice(0, 3);
}

function indexRuleItems(rules) {
  const byId = new Map();
  for (const file of asArray(rules)) {
    for (const item of asArray(file.items)) {
      byId.set(item.id, {
        id: item.id,
        text: item.text,
        scope: file.scope,
        path: file.path,
        repo: file.repo ?? null,
        chars: Array.from(String(item.text ?? '')).length,
      });
    }
  }
  return byId;
}

function liftFromAblation(event) {
  const base = typeof event.base_score === 'number' ? event.base_score : 0;
  const withRule = typeof event.with_rule_score === 'number' ? event.with_rule_score : 0;
  return Math.trunc(withRule - base);
}

function latestAblationByRule(records) {
  const map = new Map();
  for (const record of records) {
    if (record.event_type !== 'ablation' || !record.rule_id) continue;
    const prev = map.get(record.rule_id);
    const t = Date.parse(record.ts ?? '');
    const prevT = Date.parse(prev?.ts ?? '');
    if (!prev || (!Number.isNaN(t) && (Number.isNaN(prevT) || t >= prevT))) {
      map.set(record.rule_id, record);
    }
  }
  return map;
}

function decidedActionsByRule(records) {
  const map = new Map();
  for (const record of records) {
    if (record.event_type !== 'decision' || !record.rule_id) continue;
    const prev = map.get(record.rule_id);
    const t = Date.parse(record.ts ?? '');
    const prevT = Date.parse(prev?.ts ?? '');
    if (!prev || (!Number.isNaN(t) && (Number.isNaN(prevT) || t >= prevT))) {
      map.set(record.rule_id, record);
    }
  }
  return map;
}

const TAG_RULE_HINTS = {
  'api-contract': ['契約', 'API', 'フィールド', '呼び出し側'],
  'stale-cache': ['キャッシュ', '一時ファイル'],
  'doc-sync': ['ドキュメント', '手順書', 'サンプルコード'],
  'empty-state': ['空の状態', '空状態', '空配列'],
  'bom-handling': ['BOM', '文字コード'],
  'boundary-input': ['境界値', '空入力', '空ファイル'],
  'port-conflict': ['ポート'],
  'timezone-format': ['タイムゾーン', 'ISO-8601', '日付'],
};

function scoreTagMatch(tag, text) {
  if (!tag || !text) return 0;
  const hints = TAG_RULE_HINTS[tag] ?? tag.split('-').filter((p) => p.length >= 3);
  let score = 0;
  for (const hint of hints) {
    if (text.includes(hint)) score += 1;
  }
  return score;
}

function guessRuleIdForLesson(lessonId, tag, ruleIndex) {
  let bestId = null;
  let bestScore = 0;
  if (typeof tag === 'string' && tag) {
    for (const [id, item] of ruleIndex) {
      const score = scoreTagMatch(tag, item.text ?? '');
      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    if (bestId) return bestId;
  }
  if (typeof lessonId === 'string') {
    const m = /^L-(\d+)$/i.exec(lessonId);
    if (m) {
      const padded = `R-${m[1].padStart(3, '0')}`;
      if (ruleIndex.has(padded)) return padded;
      if (ruleIndex.has(`R-${m[1]}`)) return `R-${m[1]}`;
    }
  }
  return null;
}

function placementForRule(ruleId, ruleItem, ablation) {
  if (ablation) {
    const lift = liftFromAblation(ablation);
    if (lift <= 0) return { placement: PLACEMENT.BASE_PASS, lift_pt: lift };
    if (ruleItem && MECHANIZE_HINT.test(ruleItem.text)) {
      return { placement: PLACEMENT.MECHANIZE, lift_pt: lift };
    }
    return { placement: PLACEMENT.PROMPT_REQUIRED, lift_pt: lift };
  }
  if (ruleItem && MECHANIZE_HINT.test(ruleItem.text)) {
    return { placement: PLACEMENT.MECHANIZE, lift_pt: null };
  }
  return { placement: PLACEMENT.PROMPT_REQUIRED, lift_pt: null };
}

function transferBadge(projectCount) {
  if (projectCount >= 2) return `${projectCount}案件で再発`;
  if (projectCount === 1) return '1案件のみ';
  return '案件数不明';
}

function buildApprovalQueue(records, rules) {
  const ruleIndex = indexRuleItems(rules);
  const ablations = latestAblationByRule(records);
  const decisions = decidedActionsByRule(records);

  const promote = [];
  const byLesson = new Map();
  for (const record of records) {
    if (!isFailureOutcome(record)) continue;
    const id = record.lesson_id;
    if (!id) continue;
    if (!byLesson.has(id)) {
      byLesson.set(id, {
        lesson_id: id,
        tag: record.tag ?? null,
        projects: new Set(),
        count: 0,
        notes: [],
      });
    }
    const row = byLesson.get(id);
    row.count += 1;
    if (record.project_id) row.projects.add(record.project_id);
    if (record.tag) row.tag = record.tag;
    if (record.note) row.notes.push(record.note);
  }

  for (const row of byLesson.values()) {
    if (row.projects.size < 2) continue;
    const target_rule_id = guessRuleIdForLesson(row.lesson_id, row.tag, ruleIndex);
    const decision = target_rule_id ? decisions.get(target_rule_id) : null;
    if (decision && (decision.action === 'promote' || decision.action === 'tier1_graduate')) {
      continue;
    }
    const ablation = target_rule_id ? ablations.get(target_rule_id) : null;
    const ruleItem = target_rule_id ? ruleIndex.get(target_rule_id) : null;
    const { placement, lift_pt } = placementForRule(target_rule_id, ruleItem, ablation);
    promote.push({
      id: `promote:${row.lesson_id}`,
      kind: 'promote',
      lesson_id: row.lesson_id,
      tag: row.tag,
      target_rule_id,
      projects: [...row.projects].sort(),
      project_count: row.projects.size,
      count: row.count,
      expected_effect: `${row.projects.size}案件で再発した ${row.tag ?? row.lesson_id} をルール化し、同種の missed/rework を抑止する`,
      ignore_risk: `放置すると ${row.tag ?? row.lesson_id} が別案件でも再発し、手戻りが続く`,
      transfer_badge: transferBadge(row.projects.size),
      placement,
      lift_pt,
      before_after: ablation
        ? { base_score: ablation.base_score, with_rule_score: ablation.with_rule_score, n: ablation.n }
        : null,
    });
  }
  promote.sort((a, b) => b.project_count - a.project_count || b.count - a.count);

  const prune = [];
  const tier1_graduate = [];
  for (const [ruleId, ablation] of ablations) {
    const lift_pt = liftFromAblation(ablation);
    const ruleItem = ruleIndex.get(ruleId) ?? null;
    const { placement } = placementForRule(ruleId, ruleItem, ablation);
    const decision = decisions.get(ruleId);
    const alreadyPruned = decision && (decision.action === 'prune' || decision.action === 'tier1_graduate');

    if (lift_pt <= 0) {
      if (!alreadyPruned) {
        prune.push({
          id: `prune:${ruleId}`,
          kind: 'prune',
          target_rule_id: ruleId,
          lesson_id: null,
          tag: null,
          projects: ablation.project_id ? [ablation.project_id] : [],
          project_count: ablation.project_id ? 1 : 0,
          count: 1,
          expected_effect: `${ruleId} は lift_pt=${lift_pt} のため削除・圧縮しても合格率を落とさない`,
          ignore_risk: '効果のないルールが残り、文字数ゲートを圧迫する',
          transfer_badge: '素モデル比較',
          placement: PLACEMENT.BASE_PASS,
          lift_pt,
          before_after: {
            base_score: ablation.base_score,
            with_rule_score: ablation.with_rule_score,
            n: ablation.n,
          },
        });
      }
      // Tier1 にある素で合格ルールは卒業候補にも載せる
      if (ruleItem?.scope === 'global' && !alreadyPruned) {
        tier1_graduate.push({
          id: `tier1_graduate:${ruleId}`,
          kind: 'tier1_graduate',
          target_rule_id: ruleId,
          lesson_id: null,
          tag: null,
          projects: ablation.project_id ? [ablation.project_id] : [],
          project_count: ablation.project_id ? 1 : 0,
          count: 1,
          expected_effect: `${ruleId} を Tier1 から外しても素のモデルで合格する`,
          ignore_risk: '常時読込枠を無駄に占有し続ける',
          transfer_badge: 'Tier1卒業候補',
          placement,
          lift_pt,
          before_after: {
            base_score: ablation.base_score,
            with_rule_score: ablation.with_rule_score,
            n: ablation.n,
          },
        });
      }
    }
  }

  return { promote, prune, tier1_graduate };
}

function buildLastImprovementScorecard(records) {
  const decisions = asArray(records)
    .filter((r) => r.event_type === 'decision' && ['promote', 'prune', 'tier1_graduate'].includes(r.action))
    .slice()
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  if (decisions.length === 0) {
    return null;
  }
  const last = decisions[decisions.length - 1];
  const afterTs = Date.parse(last.ts ?? '');
  const miniAfter = asArray(records)
    .filter((r) => r.event_type === 'mini_bench')
    .filter((r) => {
      const t = Date.parse(r.ts ?? '');
      return !Number.isNaN(t) && !Number.isNaN(afterTs) && t >= afterTs;
    })
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const miniBefore = asArray(records)
    .filter((r) => r.event_type === 'mini_bench')
    .filter((r) => {
      const t = Date.parse(r.ts ?? '');
      return !Number.isNaN(t) && !Number.isNaN(afterTs) && t < afterTs;
    })
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));

  const before = miniBefore.length ? miniBefore[miniBefore.length - 1] : null;
  const after = miniAfter.length ? miniAfter[0] : null;
  const ablation = asArray(records)
    .filter((r) => r.event_type === 'ablation' && r.rule_id === last.rule_id)
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)))
    .at(-1);

  return {
    rule_id: last.rule_id,
    action: last.action,
    ts: last.ts ?? null,
    project_id: last.project_id ?? null,
    note: last.note ?? null,
    char_delta: last.char_delta ?? null,
    replaced_rule_id: last.replaced_rule_id ?? null,
    before: before
      ? {
          ts: before.ts,
          work_pass_rate: before.work_pass_rate,
          hidden_pass_rate: before.hidden_pass_rate,
          base_pass_rate: before.base_pass_rate,
        }
      : null,
    after: after
      ? {
          ts: after.ts,
          work_pass_rate: after.work_pass_rate,
          hidden_pass_rate: after.hidden_pass_rate,
          base_pass_rate: after.base_pass_rate,
        }
      : null,
    ablation: ablation
      ? {
          base_score: ablation.base_score,
          with_rule_score: ablation.with_rule_score,
          lift_pt: liftFromAblation(ablation),
          n: ablation.n,
        }
      : null,
  };
}

function buildHistory(records, benchmarks) {
  const series = asArray(records)
    .filter((r) => r.event_type === 'mini_bench')
    .map((r) => ({
      ts: r.ts ?? null,
      project_id: r.project_id ?? null,
      wave_id: r.wave_id ?? null,
      category: r.category ?? null,
      model_version: r.model_version ?? null,
      work_pass_rate: r.work_pass_rate,
      hidden_pass_rate: r.hidden_pass_rate,
      base_pass_rate: r.base_pass_rate,
      model_updated: r.model_updated === true,
      trace_sample: r.trace_sample ?? null,
    }))
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));

  const model_updated_markers = series
    .filter((p) => p.model_updated)
    .map((p) => ({
      ts: p.ts,
      project_id: p.project_id,
      model_version: p.model_version,
    }));

  return {
    series,
    model_updated_markers,
    benchmarks: asArray(benchmarks).map((b) => ({ ...b })),
  };
}

function buildInventory(records, rules) {
  const ruleIndex = indexRuleItems(rules);
  const ablations = latestAblationByRule(records);
  const placements = {
    [PLACEMENT.PROMPT_REQUIRED]: [],
    [PLACEMENT.MECHANIZE]: [],
    [PLACEMENT.BASE_PASS]: [],
  };

  const seen = new Set();
  for (const [ruleId, item] of ruleIndex) {
    seen.add(ruleId);
    const ablation = ablations.get(ruleId) ?? null;
    const { placement, lift_pt } = placementForRule(ruleId, item, ablation);
    placements[placement].push({
      rule_id: ruleId,
      text: item.text,
      scope: item.scope,
      path: item.path,
      lift_pt,
      before_after: ablation
        ? { base_score: ablation.base_score, with_rule_score: ablation.with_rule_score, n: ablation.n }
        : null,
    });
  }

  // ルールファイルに無いが ablation だけあるものも棚卸しに載せる
  for (const [ruleId, ablation] of ablations) {
    if (seen.has(ruleId)) continue;
    const lift_pt = liftFromAblation(ablation);
    const placement = lift_pt <= 0 ? PLACEMENT.BASE_PASS : PLACEMENT.PROMPT_REQUIRED;
    placements[placement].push({
      rule_id: ruleId,
      text: null,
      scope: null,
      path: null,
      lift_pt,
      before_after: {
        base_score: ablation.base_score,
        with_rule_score: ablation.with_rule_score,
        n: ablation.n,
      },
    });
  }

  for (const key of Object.keys(placements)) {
    placements[key].sort((a, b) => String(a.rule_id).localeCompare(String(b.rule_id)));
  }

  const env_fix_queue = asArray(records)
    .filter((r) => r.blame === 'env')
    .map((r) => ({
      ts: r.ts ?? null,
      project_id: r.project_id ?? null,
      event_type: r.event_type,
      reason: r.blame_reason ?? r.note ?? null,
      evidence_ref: r.evidence_ref ?? null,
    }));

  return {
    placements,
    env_fix_queue,
    mechanism_queue: placements[PLACEMENT.MECHANIZE].map((item) => ({ ...item })),
  };
}

function buildCharBudget(rules, charLimit) {
  const limit = typeof charLimit === 'number' && Number.isFinite(charLimit) ? charLimit : DEFAULT_CHAR_LIMIT;
  const current_chars = asArray(rules)
    .filter((r) => r.scope === 'global')
    .reduce((sum, r) => sum + (typeof r.chars === 'number' ? r.chars : 0), 0);
  const remaining_chars = limit - current_chars;
  return {
    current_chars,
    limit,
    remaining_chars,
    over_limit: remaining_chars < 0,
  };
}

function emptyDashboard(warnings, charLimit) {
  const roleReport = scoreRecords([]);
  return {
    summary: {
      record_count: 0,
      project_count: 0,
      outcome_counts: emptyOutcomeCounts(),
      role_totals: Object.fromEntries(ROLES.map((r) => [r, roleReport.roles[r].total])),
      latest_model_version: null,
    },
    verification_badges: {
      auto_test: { value: null, evidence_ref: null, ts: null, project_id: null, counts: { PASS: 0, FAIL: 0, SKIP: 0 } },
      live_check: {
        value: null,
        evidence_ref: null,
        ts: null,
        project_id: null,
        counts: { 未確認: 0, API済: 0, UI済: 0 },
      },
    },
    overkill: { count: 0, items: [], flagged: false },
    blame_breakdown: { agent: 0, pl_brief: 0, env: 0 },
    top_issues: [],
    approval_queue: { promote: [], prune: [], tier1_graduate: [] },
    last_improvement_scorecard: null,
    roles: roleReport,
    history: { series: [], model_updated_markers: [], benchmarks: [] },
    inventory: {
      placements: {
        [PLACEMENT.PROMPT_REQUIRED]: [],
        [PLACEMENT.MECHANIZE]: [],
        [PLACEMENT.BASE_PASS]: [],
      },
      env_fix_queue: [],
      mechanism_queue: [],
    },
    warnings: copyWarnings(warnings),
    projects: [],
    char_budget: buildCharBudget([], charLimit),
    condition_comparison: {
      groups: [],
      active_report_rubric: DEFAULT_REPORT_RUBRIC_ID,
      available_report_rubrics: listReportRubrics(),
    },
  };
}

/**
 * ワークスペースからダッシュボード用データを組み立てる純粋関数。
 * workspace 入力は一切ミューテートしない。
 * reportRubricId / report_rubric で報告品質ルーブリックを切替え、生 JSONL は書き換えない。
 */
export function buildDashboardData(workspace, options = {}) {
  const scope = options.scope ?? 'all';
  const project = options.project ?? null;
  const charLimit = options.charLimit ?? options.char_limit ?? DEFAULT_CHAR_LIMIT;
  const requestedRubric = options.reportRubricId ?? options.report_rubric ?? null;
  const reportRubricId = resolveReportRubricId(
    requestedRubric == null || requestedRubric === ''
      ? DEFAULT_REPORT_RUBRIC_ID
      : requestedRubric,
  );

  const source = workspace && typeof workspace === 'object' ? workspace : {};
  const allRecords = asArray(source.records);
  const allRules = asArray(source.rules);
  const allBenchmarks = asArray(source.benchmarks);
  const warnings = copyWarnings(asArray(source.warnings));
  // 未知 / プロトタイプ汚染キーは既定へフォールバックし、warnings に記録する（§4）
  if (
    requestedRubric != null &&
    requestedRubric !== '' &&
    !isKnownReportRubricId(requestedRubric)
  ) {
    warnings.push({
      file: 'report_rubric',
      line: 0,
      message: `未知の report_rubric ${JSON.stringify(String(requestedRubric))} のため既定 ${DEFAULT_REPORT_RUBRIC_ID} にフォールバックしました`,
    });
  }

  const records = filterRecords(allRecords, { scope, project });
  const projectCategories = buildProjectCategories(allRecords);
  const benchmarks = filterBenchmarks(allBenchmarks, { scope, project, projectCategories });
  // ルールはプロジェクト横断の棚卸し対象。project 指定時もグローバル＋当該 repo を優先するが、
  // path に project_id を含むものだけに絞る（無ければ全ルールを維持して文字数ゲートを壊さない）。
  const rules =
    project == null
      ? allRules
      : allRules.filter((r) => r.scope === 'global' || (typeof r.path === 'string' && r.path.includes(project)) || (typeof r.repo === 'string' && r.repo.includes(project)));

  if (records.length === 0 && rules.length === 0 && benchmarks.length === 0) {
    const empty = emptyDashboard(warnings, charLimit);
    empty.char_budget = buildCharBudget(rules, charLimit);
    empty.inventory = buildInventory([], rules);
    empty.projects = buildProjects([]);
    empty.warnings = warnings;
    empty.condition_comparison = buildConditionComparison([], { reportRubricId });
    return empty;
  }

  const roleReport = scoreRecords(records);

  return {
    summary: buildSummary(records, roleReport),
    verification_badges: buildVerificationBadges(records),
    overkill: buildOverkill(records),
    blame_breakdown: buildBlameBreakdown(records),
    top_issues: buildTopIssues(records),
    approval_queue: buildApprovalQueue(records, rules),
    last_improvement_scorecard: buildLastImprovementScorecard(records),
    roles: roleReport,
    history: buildHistory(records, benchmarks),
    inventory: buildInventory(records, rules),
    warnings,
    projects: buildProjects(records),
    char_budget: buildCharBudget(rules, charLimit),
    condition_comparison: buildConditionComparison(records, { reportRubricId }),
  };
}
