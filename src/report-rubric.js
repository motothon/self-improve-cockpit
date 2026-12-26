/**
 * PR 報告の正確性・可観測性を評価するバージョン付き宣言的ルーブリック。
 * 生データ原本（report_evidence）は書き換えず、ルール版切替だけで再評価できる。
 */

export const DEFAULT_REPORT_RUBRIC_ID = 'report-v1';

export const REPORT_LEVELS = {
  high: { level: 'high', level_label: '高' },
  medium: { level: 'medium', level_label: '中' },
  low: { level: 'low', level_label: '低' },
  unmeasured: { level: 'unmeasured', level_label: '未計測' },
};

const CATEGORY_META = {
  accuracy: { id: 'accuracy', label: '報告正確性' },
  decision_context: { id: 'decision_context', label: '判断材料' },
  artifact_readability: { id: 'artifact_readability', label: 'Artifact 可読性' },
};

const PREMISE_KEYWORDS = [
  /前提/,
  /assumption/i,
  /前提条件/,
  /based on/i,
];

const UNVERIFIED_KEYWORDS = [
  /未検証/,
  /未確認/,
  /unverified/i,
  /not verified/i,
  /out of scope/i,
  /検証範囲外/,
];

const REVIEWER_NOTE_KEYWORDS = [
  /注意/,
  /レビュアー/,
  /reviewer/i,
  /\bPL\b/,
  /プロダクトリード/,
  /caveat/i,
  /watch out/i,
  /確認して/,
];

const HUMAN_CONTENT_TYPES = new Set([
  'text/html',
  'text/markdown',
  'text/md',
  'text/plain',
]);

const HUMAN_PATH_RE = /\.(html?|md|markdown|txt)$/i;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function asStringArray(value) {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => typeof item === 'string')) return null;
  return value;
}

function collectTextBlob(evidence) {
  const parts = [];
  if (typeof evidence.pr_body === 'string') parts.push(evidence.pr_body);
  if (Array.isArray(evidence.pr_comments)) {
    for (const item of evidence.pr_comments) {
      if (typeof item === 'string') parts.push(item);
      else if (isPlainObject(item) && typeof item.body === 'string') parts.push(item.body);
    }
  }
  if (Array.isArray(evidence.artifacts)) {
    for (const art of evidence.artifacts) {
      if (!isPlainObject(art)) continue;
      if (typeof art.summary === 'string') parts.push(art.summary);
      if (typeof art.title === 'string') parts.push(art.title);
    }
  }
  return parts.join('\n');
}

function textMatchesAny(text, patterns) {
  if (!text) return false;
  return patterns.some((re) => re.test(text));
}

function listArtifacts(evidence) {
  return Array.isArray(evidence.artifacts)
    ? evidence.artifacts.filter((a) => isPlainObject(a))
    : [];
}

function isHumanReadableArtifact(art) {
  if (art.human_readable === true) return true;
  if (art.human_readable === false) return false;
  const ct = typeof art.content_type === 'string' ? art.content_type.toLowerCase() : '';
  if (HUMAN_CONTENT_TYPES.has(ct)) return true;
  if (typeof art.path === 'string' && HUMAN_PATH_RE.test(art.path)) return true;
  return false;
}

function hasCoverageOrMutationReport(artifacts, { requireBoth = false } = {}) {
  const kinds = new Set(artifacts.map((a) => a.kind).filter(Boolean));
  const hasCoverage = kinds.has('coverage');
  const hasMutation = kinds.has('mutation');
  if (requireBoth) return hasCoverage && hasMutation;
  return hasCoverage || hasMutation;
}

function hasHumanSummary(evidence, artifacts) {
  if (artifacts.some((a) => a.kind === 'summary' && isHumanReadableArtifact(a))) return true;
  if (artifacts.some((a) => typeof a.summary === 'string' && a.summary.trim() !== '')) return true;
  const body = typeof evidence.pr_body === 'string' ? evidence.pr_body : '';
  return /##\s*(まとめ|要約|Summary|What changed)/i.test(body);
}

function evaluateClaimedTests(evidence, { requireExactPass = false } = {}) {
  const claimed = asStringArray(evidence.claimed_tests);
  const passed = asStringArray(evidence.actual_tests_passed);
  const failed = asStringArray(evidence.actual_tests_failed);
  if (claimed === null && passed === null && failed === null) {
    return { status: 'unmeasured' };
  }
  if (claimed === null || claimed.length === 0) {
    // 件数だけ報告フラグがある場合は別チェックで落とす。ここでは名前照合の材料なし。
    return { status: 'unmeasured' };
  }
  if (passed === null && failed === null) {
    return { status: 'unmeasured' };
  }
  const passedSet = new Set(passed ?? []);
  const failedSet = new Set(failed ?? []);
  const missing = claimed.filter((name) => !passedSet.has(name));
  const inFailed = claimed.filter((name) => failedSet.has(name));
  if (requireExactPass) {
    const ok = missing.length === 0 && inFailed.length === 0;
    return {
      status: ok ? 'pass' : 'fail',
      detail: ok
        ? null
        : `未通過または欠落: ${[...new Set([...missing, ...inFailed])].join(', ') || '(empty)'}`,
    };
  }
  // v1: 報告名が実通過に含まれ、失敗一覧に無いこと
  const ok = missing.length === 0 && inFailed.length === 0;
  return {
    status: ok ? 'pass' : 'fail',
    detail: ok
      ? null
      : `報告テストと実結果の不整合: missing=${missing.join('|') || '-'} failed=${inFailed.join('|') || '-'}`,
  };
}

function evaluateCountOnly(evidence) {
  if (evidence.claimed_test_count_only === true) {
    return { status: 'fail', detail: '件数だけ報告（テスト名なし）' };
  }
  if (evidence.claimed_test_count_only === false) {
    return { status: 'pass' };
  }
  const claimed = asStringArray(evidence.claimed_tests);
  // 明示フラグもテスト名もない場合は未計測（件数報告かどうか判定不能）
  if (claimed === null) return { status: 'unmeasured' };
  if (claimed.length === 0) {
    return { status: 'fail', detail: 'claimed_tests が空（件数だけ報告の疑い）' };
  }
  return { status: 'pass' };
}

function evaluateCiConsistency(evidence) {
  const actual = evidence.ci_status;
  const claimed = evidence.claimed_ci_status;
  if (
    (actual === undefined || actual === null) &&
    (claimed === undefined || claimed === null)
  ) {
    return { status: 'unmeasured' };
  }
  if (actual === undefined || actual === null || claimed === undefined || claimed === null) {
    // 片方だけある場合は照合不能 → 未計測（0 埋めしない）
    return { status: 'unmeasured' };
  }
  return actual === claimed
    ? { status: 'pass' }
    : { status: 'fail', detail: `claimed=${claimed} actual=${actual}` };
}

function evaluateKeywordCheck(evidence, patterns, { minHits = 1 } = {}) {
  const text = collectTextBlob(evidence);
  if (!text.trim()) return { status: 'unmeasured' };
  const hits = patterns.filter((re) => re.test(text)).length;
  if (hits >= minHits) return { status: 'pass' };
  return { status: 'fail', detail: `キーワード一致 ${hits}/${minHits}` };
}

function buildCheckDefs(variant) {
  const strict = variant === 'strict';
  return [
    {
      id: 'claimed_tests_match',
      category: 'accuracy',
      label: '報告テストの実在・通過照合',
      evaluate: (evidence) =>
        evaluateClaimedTests(evidence, { requireExactPass: strict }),
    },
    {
      id: 'not_count_only',
      category: 'accuracy',
      label: '件数だけ報告でないこと',
      evaluate: (evidence) => evaluateCountOnly(evidence),
    },
    {
      id: 'ci_status_consistent',
      category: 'accuracy',
      label: 'CI 報告と実 CI の整合',
      evaluate: (evidence) => evaluateCiConsistency(evidence),
    },
    {
      id: 'premises_documented',
      category: 'decision_context',
      label: '前提の明記',
      evaluate: (evidence) =>
        evaluateKeywordCheck(evidence, PREMISE_KEYWORDS, { minHits: strict ? 2 : 1 }),
    },
    {
      id: 'unverified_scope_documented',
      category: 'decision_context',
      label: '未検証範囲の明記',
      evaluate: (evidence) =>
        evaluateKeywordCheck(evidence, UNVERIFIED_KEYWORDS, { minHits: strict ? 2 : 1 }),
    },
    {
      id: 'reviewer_notes_documented',
      category: 'decision_context',
      label: 'PL/レビュアー注意点の明記',
      evaluate: (evidence) =>
        evaluateKeywordCheck(evidence, REVIEWER_NOTE_KEYWORDS, { minHits: strict ? 2 : 1 }),
    },
    {
      id: 'human_readable_artifact',
      category: 'artifact_readability',
      label: '人間可読 Artifact の有無',
      evaluate: (evidence) => {
        const artifacts = listArtifacts(evidence);
        if (artifacts.length === 0 && evidence.artifacts == null) {
          return { status: 'unmeasured' };
        }
        if (artifacts.length === 0) return { status: 'fail', detail: 'Artifact なし' };
        const ok = artifacts.some(isHumanReadableArtifact);
        return ok ? { status: 'pass' } : { status: 'fail', detail: '人間可読 Artifact なし' };
      },
    },
    {
      id: 'human_summary',
      category: 'artifact_readability',
      label: '人間向け要約',
      evaluate: (evidence) => {
        const artifacts = listArtifacts(evidence);
        const hasBody = typeof evidence.pr_body === 'string' && evidence.pr_body.trim() !== '';
        if (artifacts.length === 0 && !hasBody && evidence.artifacts == null) {
          return { status: 'unmeasured' };
        }
        return hasHumanSummary(evidence, artifacts)
          ? { status: 'pass' }
          : { status: 'fail', detail: '人間向け要約なし' };
      },
    },
    {
      id: 'coverage_mutation_report',
      category: 'artifact_readability',
      label: 'カバレッジ/変異の人間可読レポート',
      evaluate: (evidence) => {
        const artifacts = listArtifacts(evidence);
        if (artifacts.length === 0 && evidence.artifacts == null) {
          return { status: 'unmeasured' };
        }
        const ok = hasCoverageOrMutationReport(artifacts, { requireBoth: strict });
        if (ok) {
          // 該当レポート自体が人間可読であること（strict は両方必須）
          const targets = artifacts.filter(
            (a) =>
              (a.kind === 'coverage' || a.kind === 'mutation') && isHumanReadableArtifact(a),
          );
          if (strict) {
            const kinds = new Set(targets.map((a) => a.kind));
            if (kinds.has('coverage') && kinds.has('mutation')) return { status: 'pass' };
            return { status: 'fail', detail: 'coverage と mutation の人間可読レポートが揃っていない' };
          }
          if (targets.length > 0) return { status: 'pass' };
          return { status: 'fail', detail: 'カバレッジ/変異レポートが人間可読でない' };
        }
        return {
          status: 'fail',
          detail: strict
            ? 'coverage と mutation の両方のレポートが必要'
            : 'coverage / mutation レポートなし',
        };
      },
    },
  ];
}

/** 宣言的ルーブリック定義（データ）。評価ロジックは evaluateReportEvidence が解釈する。 */
export const REPORT_RUBRICS = Object.freeze({
  'report-v1': Object.freeze({
    id: 'report-v1',
    label: '報告品質 v1（標準）',
    variant: 'standard',
    checks: Object.freeze(buildCheckDefs('standard')),
  }),
  'report-v1-strict': Object.freeze({
    id: 'report-v1-strict',
    label: '報告品質 v1-strict（厳格）',
    variant: 'strict',
    checks: Object.freeze(buildCheckDefs('strict')),
  }),
});

export function listReportRubrics() {
  return Object.values(REPORT_RUBRICS).map((r) => ({
    id: r.id,
    label: r.label,
  }));
}

export function resolveReportRubricId(rubricId) {
  if (typeof rubricId === 'string' && REPORT_RUBRICS[rubricId]) return rubricId;
  return DEFAULT_REPORT_RUBRIC_ID;
}

function emptyCategory(id) {
  return {
    id,
    label: CATEGORY_META[id].label,
    passed_checks: 0,
    evaluated_checks: 0,
    unmeasured_checks: 0,
    score_pct: null,
  };
}

function levelFromScore(scorePct) {
  if (scorePct == null) return REPORT_LEVELS.unmeasured;
  if (scorePct >= 80) return REPORT_LEVELS.high;
  if (scorePct >= 60) return REPORT_LEVELS.medium;
  return REPORT_LEVELS.low;
}

function unmeasuredResult(rubricVersion) {
  const categories = Object.fromEntries(
    Object.keys(CATEGORY_META).map((id) => [id, emptyCategory(id)]),
  );
  return {
    rubric_version: rubricVersion,
    score_pct: null,
    level: 'unmeasured',
    level_label: '未計測',
    passed_checks: 0,
    evaluated_checks: 0,
    unmeasured_checks: 0,
    categories,
    checks: [],
    artifact_count: 0,
    human_readable_artifact_count: 0,
  };
}

/**
 * report_evidence を指定ルーブリックで評価する純粋関数。
 * evidence が null/undefined、または評価可能チェックが 0 件のときは未計測（0 埋めしない）。
 */
export function evaluateReportEvidence(evidence, rubricId = DEFAULT_REPORT_RUBRIC_ID) {
  const resolvedId = resolveReportRubricId(rubricId);
  const rubric = REPORT_RUBRICS[resolvedId];

  if (evidence === undefined || evidence === null) {
    return unmeasuredResult(resolvedId);
  }
  if (!isPlainObject(evidence)) {
    return unmeasuredResult(resolvedId);
  }

  const artifacts = listArtifacts(evidence);
  const artifact_count = artifacts.length;
  const human_readable_artifact_count = artifacts.filter(isHumanReadableArtifact).length;

  const categories = Object.fromEntries(
    Object.keys(CATEGORY_META).map((id) => [id, emptyCategory(id)]),
  );
  const checks = [];
  let passed_checks = 0;
  let evaluated_checks = 0;
  let unmeasured_checks = 0;

  for (const def of rubric.checks) {
    const result = def.evaluate(evidence) ?? { status: 'unmeasured' };
    const status = result.status === 'pass' || result.status === 'fail' ? result.status : 'unmeasured';
    const row = {
      id: def.id,
      category: def.category,
      label: def.label,
      status,
      detail: result.detail ?? null,
    };
    checks.push(row);
    const cat = categories[def.category];
    if (status === 'unmeasured') {
      unmeasured_checks += 1;
      cat.unmeasured_checks += 1;
    } else {
      evaluated_checks += 1;
      cat.evaluated_checks += 1;
      if (status === 'pass') {
        passed_checks += 1;
        cat.passed_checks += 1;
      }
    }
  }

  for (const cat of Object.values(categories)) {
    if (cat.evaluated_checks === 0) {
      cat.score_pct = null;
    } else {
      cat.score_pct = Math.round((cat.passed_checks / cat.evaluated_checks) * 1000) / 10;
    }
  }

  if (evaluated_checks === 0) {
    return {
      ...unmeasuredResult(resolvedId),
      unmeasured_checks,
      categories,
      checks,
      artifact_count,
      human_readable_artifact_count,
    };
  }

  const score_pct = Math.round((passed_checks / evaluated_checks) * 1000) / 10;
  const levelInfo = levelFromScore(score_pct);
  return {
    rubric_version: resolvedId,
    score_pct,
    level: levelInfo.level,
    level_label: levelInfo.level_label,
    passed_checks,
    evaluated_checks,
    unmeasured_checks,
    categories,
    checks,
    artifact_count,
    human_readable_artifact_count,
  };
}

export function scorePctToLevel(scorePct) {
  return levelFromScore(scorePct);
}
