/**
 * 条件比較タブ用の純粋関数（DOM / fetch 非依存）。
 * 未計測は null のまま扱い、0 埋めしない。
 */

export const UNMEASURED_LABEL = '未計測';

/** 棒グラフ内の未計測マーカー（短くして隣接ラベルの重なりを避ける） */
export const UNMEASURED_BAR_MARK = '—';

/** 条件比較 SVG の既定余白（軸タイトル・1.0x・斜め X ラベル用） */
export const COMPARISON_CHART_PADDING = {
  top: 34,
  right: 36,
  bottom: 66,
  left: 52,
};

export const TRUST_TONES = {
  high: 'ok',
  medium: 'warning',
  low: 'danger',
  unmeasured: 'muted',
};

export const VERDICT_LABELS = {
  baseline: 'ベースライン',
  improved: '改善',
  regressed: '悪化',
  mixed: '改善・悪化混在',
  neutral: '同等',
  unmeasured: '比較不可',
};

export const VERDICT_TONES = {
  baseline: 'muted',
  improved: 'ok',
  regressed: 'danger',
  mixed: 'warning',
  neutral: 'muted',
  unmeasured: 'muted',
};

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isMeasuredNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * null/非有限 → 未計測。0 は計測済みとしてそのまま表示する。
 * @param {unknown} value
 * @param {{ digits?: number, suffix?: string }} [opts]
 * @returns {string}
 */
export function formatMeasuredOrUnmeasured(value, opts = {}) {
  if (!isMeasuredNumber(value)) return UNMEASURED_LABEL;
  const digits = opts.digits ?? 0;
  const suffix = opts.suffix ?? '';
  const n = digits > 0 ? Number(value).toFixed(digits) : String(Math.trunc(value));
  return `${n}${suffix}`;
}

/**
 * 合格率・カバレッジ等（0..100）。小数1桁。
 * @param {unknown} value
 * @returns {string}
 */
export function formatPercentOrUnmeasured(value) {
  if (!isMeasuredNumber(value)) return UNMEASURED_LABEL;
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text}%`;
}

/**
 * 素モデル比倍率。0 も計測済み。null は未計測。
 * @param {unknown} value
 * @returns {string}
 */
export function formatRatioOrUnmeasured(value) {
  if (!isMeasuredNumber(value)) return UNMEASURED_LABEL;
  const rounded = Math.round(value * 100) / 100;
  return `${rounded}x`;
}

/**
 * F2P / P2P の passed/total。どちらか未計測なら未計測。
 * @param {unknown} passed
 * @param {unknown} total
 * @returns {string}
 */
export function formatPassedTotal(passed, total) {
  if (!isMeasuredNumber(passed) || !isMeasuredNumber(total)) return UNMEASURED_LABEL;
  return `${Math.trunc(passed)}/${Math.trunc(total)}`;
}

/**
 * @param {unknown} trustLevel
 * @returns {'ok' | 'warning' | 'danger' | 'muted'}
 */
export function trustTone(trustLevel) {
  return TRUST_TONES[trustLevel] ?? 'muted';
}

/**
 * @param {unknown} trustLevel
 * @param {unknown} [trustLabel]
 * @returns {string}
 */
export function trustLabelText(trustLevel, trustLabel) {
  if (typeof trustLabel === 'string' && trustLabel.trim()) return trustLabel;
  if (trustLevel === 'high') return '高信頼';
  if (trustLevel === 'medium') return '中';
  if (trustLevel === 'low') return '要確認';
  return UNMEASURED_LABEL;
}

/**
 * @param {unknown} verdict
 * @returns {string}
 */
export function verdictLabel(verdict) {
  return VERDICT_LABELS[verdict] ?? UNMEASURED_LABEL;
}

/**
 * @param {unknown} verdict
 * @returns {'ok' | 'warning' | 'danger' | 'muted'}
 */
export function verdictTone(verdict) {
  return VERDICT_TONES[verdict] ?? 'muted';
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function independentVerificationLabel(value) {
  if (value === true) return 'あり';
  if (value === false) return 'なし';
  return UNMEASURED_LABEL;
}

/**
 * 合格率 100% かつ trust_level=low の注意対象か。
 * @param {unknown} passRate
 * @param {unknown} trustLevel
 * @returns {boolean}
 */
export function needsPassRateTrustCaution(passRate, trustLevel) {
  return isMeasuredNumber(passRate) && passRate >= 100 && trustLevel === 'low';
}

/**
 * @param {unknown} baselineConditionId
 * @returns {string}
 */
export function baselineBadgeText(baselineConditionId) {
  if (typeof baselineConditionId === 'string' && baselineConditionId.trim()) {
    return baselineConditionId;
  }
  return 'ベースライン未設定';
}

/**
 * 所要時間（秒）を秒＋分換算で表示。
 * @param {unknown} durationSec
 * @returns {string}
 */
export function formatDuration(durationSec) {
  if (!isMeasuredNumber(durationSec)) return UNMEASURED_LABEL;
  const sec = Math.round(durationSec);
  if (sec < 60) return `${sec}秒`;
  const minutes = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${sec}秒（${minutes}分）` : `${sec}秒（${minutes}分${rem}秒）`;
}

/**
 * トークン数の桁区切り。
 * @param {unknown} tokens
 * @returns {string}
 */
export function formatTokens(tokens) {
  if (!isMeasuredNumber(tokens)) return UNMEASURED_LABEL;
  return Math.trunc(tokens).toLocaleString('en-US');
}

/**
 * 件数表示。null は未計測、0 は 0。
 * @param {unknown} count
 * @returns {string}
 */
export function formatCountOrUnmeasured(count) {
  if (!isMeasuredNumber(count)) return UNMEASURED_LABEL;
  return String(Math.trunc(count));
}

export const COMPACTION_WARNING_SUFFIX = '（注意：指示精度低下リスク）';

/**
 * 自動コンパクション回数の表示文言。
 * null → 未計測 / 0 → 0回 / 1以上 → N回＋注意喚起。
 * @param {unknown} count
 * @returns {string}
 */
export function formatCompactionCount(count) {
  if (!isMeasuredNumber(count)) return UNMEASURED_LABEL;
  const n = Math.trunc(count);
  if (n >= 1) return `${n}回${COMPACTION_WARNING_SUFFIX}`;
  return `${n}回`;
}

/**
 * compaction_count >= 1 のとき警告表示対象。
 * @param {unknown} count
 * @returns {boolean}
 */
export function needsCompactionWarning(count) {
  return isMeasuredNumber(count) && count >= 1;
}

/**
 * 棒が viewBox 内に収まるか（見切れ検知）。
 * @param {{ width: number, height: number, bars: Array<{ x: number, y: number, width: number, height: number }>, groupCenters?: Array<{ x: number }> }} layout
 * @returns {boolean}
 */
export function barsClipViewBox(layout) {
  if (!layout || !Array.isArray(layout.bars)) return true;
  const w = layout.width;
  const h = layout.height;
  for (const bar of layout.bars) {
    if (bar.x < -0.01 || bar.y < -0.01) return true;
    if (bar.x + bar.width > w + 0.01) return true;
    if (bar.y + bar.height > h + 0.01) return true;
  }
  if (Array.isArray(layout.groupCenters)) {
    for (const c of layout.groupCenters) {
      if (c.x < 0 || c.x > w) return true;
    }
  }
  return false;
}

/**
 * 棒グラフ用の Y 上限。計測値が無ければ fallback。
 * @param {unknown[]} values
 * @param {{ fallback?: number, padRatio?: number }} [opts]
 * @returns {number}
 */
export function yMaxForValues(values, opts = {}) {
  const fallback = opts.fallback ?? 1;
  const padRatio = opts.padRatio ?? 1.1;
  const nums = (Array.isArray(values) ? values : []).filter(isMeasuredNumber);
  if (nums.length === 0) return fallback;
  const max = Math.max(...nums, 0);
  if (max <= 0) return fallback;
  return max * padRatio;
}

/**
 * 0〜100% 固定スケール用。
 * @returns {number}
 */
export function yMaxPercent() {
  return 100;
}

/**
 * パーセント目盛り（0 / 50 / 100）。
 * @returns {number[]}
 */
export function percentTickValues() {
  return [0, 50, 100];
}

/**
 * 可変スケールの目盛り（下限0・上限 yMax）。
 * @param {number} yMax
 * @returns {number[]}
 */
export function linearTickValues(yMax) {
  const max = isMeasuredNumber(yMax) && yMax > 0 ? yMax : 1;
  return [0, max / 2, max];
}

/**
 * グループ棒グラフのレイアウト。
 * null 値は棒を描かず unmeasured フラグを立てる（0 埋めしない）。
 *
 * @param {Array<{ id: string, values: Array<number|null|undefined> }>} groups
 * @param {{
 *   width?: number,
 *   height?: number,
 *   padding?: { top?: number, right?: number, bottom?: number, left?: number },
 *   yMax?: number,
 *   seriesCount?: number,
 * }} [opts]
 * @returns {{
 *   width: number,
 *   height: number,
 *   padding: { top: number, right: number, bottom: number, left: number },
 *   plot: { x: number, y: number, width: number, height: number },
 *   yMax: number,
 *   baselineY: number | null,
 *   bars: Array<{
 *     groupIndex: number,
 *     seriesIndex: number,
 *     groupId: string,
 *     value: number | null,
 *     measured: boolean,
 *     x: number,
 *     y: number,
 *     width: number,
 *     height: number,
 *     labelX: number,
 *     labelY: number,
 *   }>,
 *   groupCenters: Array<{ groupId: string, x: number }>,
 * }}
 */
export function layoutGroupedBars(groups, opts = {}) {
  const width = opts.width ?? 320;
  const height = opts.height ?? 220;
  const padding = {
    top: opts.padding?.top ?? 24,
    right: opts.padding?.right ?? 12,
    bottom: opts.padding?.bottom ?? 40,
    left: opts.padding?.left ?? 40,
  };
  const list = Array.isArray(groups) ? groups : [];
  const seriesCount =
    opts.seriesCount ??
    Math.max(1, ...list.map((g) => (Array.isArray(g.values) ? g.values.length : 0)), 1);
  const yMax =
    opts.yMax ??
    yMaxForValues(
      list.flatMap((g) => (Array.isArray(g.values) ? g.values : [])),
      { fallback: 1 },
    );

  const plot = {
    x: padding.left,
    y: padding.top,
    width: Math.max(1, width - padding.left - padding.right),
    height: Math.max(1, height - padding.top - padding.bottom),
  };

  const groupCount = Math.max(1, list.length);
  const groupWidth = plot.width / groupCount;
  const innerPad = groupWidth * 0.18;
  const usable = Math.max(1, groupWidth - innerPad * 2);
  const barWidth = usable / seriesCount;
  const bars = [];
  const groupCenters = [];

  for (let gi = 0; gi < list.length; gi += 1) {
    const group = list[gi];
    const groupId = String(group?.id ?? '');
    const values = Array.isArray(group?.values) ? group.values : [];
    const groupX = plot.x + gi * groupWidth + innerPad;
    groupCenters.push({ groupId, x: plot.x + gi * groupWidth + groupWidth / 2 });

    for (let si = 0; si < seriesCount; si += 1) {
      const raw = values[si];
      const measured = isMeasuredNumber(raw);
      const value = measured ? raw : null;
      const x = groupX + si * barWidth;
      const ratio = measured && yMax > 0 ? Math.max(0, value) / yMax : 0;
      const barHeight = measured ? ratio * plot.height : 0;
      const y = plot.y + plot.height - barHeight;
      bars.push({
        groupIndex: gi,
        seriesIndex: si,
        groupId,
        value,
        measured,
        x,
        y: measured ? y : plot.y + plot.height * 0.35,
        width: Math.max(1, barWidth * 0.82),
        height: measured ? barHeight : Math.max(8, plot.height * 0.28),
        labelX: x + (barWidth * 0.82) / 2,
        labelY: measured ? y - 4 : plot.y + plot.height * 0.35 + Math.max(8, plot.height * 0.28) / 2,
      });
    }
  }

  const baselineY =
    yMax > 0 ? plot.y + plot.height - Math.min(1, 1 / yMax) * plot.height : null;

  return {
    width,
    height,
    padding,
    plot,
    yMax,
    baselineY,
    bars,
    groupCenters,
    groupWidth,
  };
}

/**
 * 条件名を X 軸向けに短縮する。フル名は title 用に保持する。
 * @param {unknown} label
 * @param {number} [maxChars]
 * @returns {{ display: string, full: string, truncated: boolean }}
 */
export function truncateAxisLabel(label, maxChars = 12) {
  const full = String(label ?? '');
  const limit =
    typeof maxChars === 'number' && Number.isFinite(maxChars) && maxChars >= 1
      ? Math.floor(maxChars)
      : 12;
  if (full.length <= limit) {
    return { display: full, full, truncated: false };
  }
  if (limit === 1) return { display: '…', full, truncated: true };
  return { display: `${full.slice(0, limit - 1)}…`, full, truncated: true };
}

/**
 * グループ幅から X 軸ラベルの最大文字数を見積もる（斜め配置想定）。
 * @param {number} groupWidth
 * @param {{ fontSize?: number, charWidthFactor?: number }} [opts]
 * @returns {number}
 */
export function maxCharsForGroupWidth(groupWidth, opts = {}) {
  const fontSize = opts.fontSize ?? 8;
  const factor = opts.charWidthFactor ?? 0.58;
  const gw = typeof groupWidth === 'number' && Number.isFinite(groupWidth) ? groupWidth : 0;
  // 斜め配置でも隣・viewBox 端と重ならないよう、グループ幅の 70% に抑える
  const usable = Math.max(12, gw * 0.7);
  return Math.max(4, Math.floor(usable / (fontSize * factor)));
}

/**
 * 未計測破線枠の中央マーカー。title 用フル文言（描画は unmeasuredMarkLine）。
 * @returns {{ mark: string, title: string }}
 */
export function unmeasuredBarMarker() {
  return { mark: UNMEASURED_BAR_MARK, title: UNMEASURED_LABEL };
}

/**
 * 凡例色見本を系列 color から直接指定（インデックス CSS と棒色のズレを防ぐ）。
 * @param {unknown} color
 * @returns {string}
 */
export function legendSwatchStyle(color) {
  if (typeof color !== 'string' || color.trim() === '') return '';
  return `background:${color}`;
}

/**
 * 系列の color がパレット配列順と一致するか。
 * @param {Array<{ color?: unknown }>} series
 * @param {string[]} palette
 * @returns {boolean}
 */
export function seriesColorsMatchPalette(series, palette) {
  if (!Array.isArray(series) || !Array.isArray(palette)) return false;
  if (series.length === 0) return false;
  return series.every((s, i) => s && s.color === palette[i]);
}

/**
 * 未計測枠内の中央短線（フォント非依存）。左右に pad を残して枠内に収める。
 * @param {{ x: number, y: number, width: number, height: number }} bar
 * @param {{ pad?: number }} [opts]
 * @returns {{ x1: number, x2: number, y: number }}
 */
export function unmeasuredMarkLine(bar, opts = {}) {
  const width = typeof bar?.width === 'number' && Number.isFinite(bar.width) ? bar.width : 0;
  const x = typeof bar?.x === 'number' && Number.isFinite(bar.x) ? bar.x : 0;
  const y0 = typeof bar?.y === 'number' && Number.isFinite(bar.y) ? bar.y : 0;
  const height = typeof bar?.height === 'number' && Number.isFinite(bar.height) ? bar.height : 0;
  const requestedPad = opts.pad ?? 1.5;
  const pad = width <= 0 ? 0 : Math.min(Math.max(0, requestedPad), width / 2);
  return {
    x1: x + pad,
    x2: x + width - pad,
    y: y0 + height / 2,
  };
}

/**
 * 未計測マーク線が破線枠の左右内側に収まるか。
 * @param {{ x: number, width: number }} bar
 * @param {{ x1: number, x2: number }} line
 * @returns {boolean}
 */
export function unmeasuredMarkFitsInBar(bar, line) {
  if (!bar || !line) return false;
  return line.x1 >= bar.x - 1e-9 && line.x2 <= bar.x + bar.width + 1e-9 && line.x2 >= line.x1;
}

/**
 * 連続する未計測系列のマーク線が重なるか（実描画座標・ギャップ <= 0 で重なり）。
 * @param {Array<{ measured: boolean, x: number, y: number, width: number, height: number }>} barsInGroup
 * @param {{ pad?: number }} [opts]
 * @returns {boolean}
 */
export function unmeasuredMarkersOverlap(barsInGroup, opts = {}) {
  const list = (Array.isArray(barsInGroup) ? barsInGroup : [])
    .filter((b) => b && b.measured === false)
    .map((b) => ({ bar: b, line: unmeasuredMarkLine(b, opts) }))
    .sort((a, b) => a.line.x1 - b.line.x1);
  for (let i = 1; i < list.length; i += 1) {
    const gap = list[i].line.x1 - list[i - 1].line.x2;
    if (gap <= 0) return true;
  }
  return false;
}

/**
 * 1.0x 基準線ラベルをプロット右外側（viewBox 内）へ置く。
 * @param {{ plot: { x: number, width: number }, baselineY: number | null, width: number }} layout
 * @returns {{ x: number, y: number, textAnchor: 'start' } | null}
 */
export function baselineRatioLabelPosition(layout) {
  if (!layout || layout.baselineY == null || !layout.plot) return null;
  const x = layout.plot.x + layout.plot.width + 4;
  if (x >= layout.width - 2) return null;
  return {
    x,
    y: layout.baselineY - 4,
    textAnchor: 'start',
  };
}

/**
 * Y 軸タイトルをプロット上端の左に水平配置（目盛りと重ならない）。
 * @param {{ plot: { x: number, y: number } }} layout
 * @returns {{ x: number, y: number, textAnchor: 'start' }}
 */
export function yAxisTitlePosition(layout) {
  const plot = layout?.plot ?? { x: 0, y: 34 };
  // 最上段目盛り（例: 100% / 2.39x）より上へ離す
  return {
    x: plot.x,
    y: Math.max(12, plot.y - 16),
    textAnchor: 'start',
  };
}

/**
 * 推移グラフ用 X 軸ラベル（wave_id 優先、なければ日付）。
 * @param {{ wave_id?: unknown, ts?: unknown } | null | undefined} row
 * @returns {string}
 */
export function historyAxisLabel(row) {
  if (row && typeof row.wave_id === 'string' && row.wave_id.trim()) return row.wave_id;
  if (row && typeof row.ts === 'string' && row.ts.trim()) {
    const day = row.ts.slice(0, 10);
    return day || row.ts;
  }
  return '';
}

/**
 * パーセント軸の SVG 座標（上=100, 下=0）。
 * @param {number} value
 * @param {{ top: number, height: number }} plot
 * @returns {number}
 */
export function yForPercent(value, plot) {
  const v = isMeasuredNumber(value) ? value : 0;
  const clamped = v < 0 ? 0 : v > 100 ? 100 : v;
  return plot.top + plot.height - (clamped / 100) * plot.height;
}

/* ---------- 報告の正確性・可観測性（説明責任） ---------- */

export const DEFAULT_UI_REPORT_RUBRIC_ID = 'report-v1';

/** パネル D 系列色（凡例・棒で同一定数を参照） */
export const REPORT_PANEL_D_SERIES_COLORS = ['#0b6e4f', '#3a6280', '#8a5a00'];

export const REPORT_QUALITY_LEVEL_LABELS = {
  high: '高',
  medium: '中',
  low: '要確認',
  unmeasured: UNMEASURED_LABEL,
};

export const REPORT_QUALITY_LEVEL_TONES = {
  high: 'ok',
  medium: 'warning',
  low: 'danger',
  unmeasured: 'muted',
};

export const REPORT_CATEGORY_LABELS = {
  accuracy: '正確性',
  decision_context: '判断材料',
  artifact_readability: 'Artifact 可読性',
};

export const REPORT_CHECK_STATUS_LABELS = {
  pass: 'pass',
  fail: 'fail',
  unmeasured: UNMEASURED_LABEL,
};

export const REPORT_CHECK_STATUS_TONES = {
  pass: 'ok',
  fail: 'danger',
  unmeasured: 'muted',
};

/**
 * パネル D の 3 系列定義。色は palette から同一参照して凡例ズレを防ぐ。
 * @param {string[]} [palette]
 * @returns {Array<{ key: string, label: string, color: string }>}
 */
export function reportQualityPanelDSeries(palette = REPORT_PANEL_D_SERIES_COLORS) {
  const colors = Array.isArray(palette) ? palette : REPORT_PANEL_D_SERIES_COLORS;
  return [
    { key: 'accuracy', label: REPORT_CATEGORY_LABELS.accuracy, color: colors[0] },
    {
      key: 'decision_context',
      label: REPORT_CATEGORY_LABELS.decision_context,
      color: colors[1],
    },
    {
      key: 'artifact_readability',
      label: REPORT_CATEGORY_LABELS.artifact_readability,
      color: colors[2],
    },
  ];
}

/**
 * @param {unknown} level
 * @param {unknown} [levelLabel]
 * @returns {string}
 */
export function reportQualityLevelLabel(level, levelLabel) {
  if (typeof levelLabel === 'string' && levelLabel.trim()) return levelLabel;
  if (level === 'high') return REPORT_QUALITY_LEVEL_LABELS.high;
  if (level === 'medium') return REPORT_QUALITY_LEVEL_LABELS.medium;
  if (level === 'low') return REPORT_QUALITY_LEVEL_LABELS.low;
  return REPORT_QUALITY_LEVEL_LABELS.unmeasured;
}

/**
 * @param {unknown} level
 * @returns {'ok' | 'warning' | 'danger' | 'muted'}
 */
export function reportQualityTone(level) {
  return REPORT_QUALITY_LEVEL_TONES[level] ?? 'muted';
}

/**
 * score_pct 境界: >=80 高 / >=60 中 / <60 要確認 / null 未計測。
 * @param {unknown} scorePct
 * @returns {'high' | 'medium' | 'low' | 'unmeasured'}
 */
export function reportQualityLevelFromScore(scorePct) {
  if (!isMeasuredNumber(scorePct)) return 'unmeasured';
  if (scorePct >= 80) return 'high';
  if (scorePct >= 60) return 'medium';
  return 'low';
}

/**
 * @param {unknown} scorePct
 * @returns {string}
 */
export function formatReportScorePct(scorePct) {
  if (!isMeasuredNumber(scorePct)) return UNMEASURED_LABEL;
  return formatPercentOrUnmeasured(scorePct);
}

/**
 * @param {unknown} passed
 * @param {unknown} evaluated
 * @returns {string}
 */
export function formatReportPassedEvaluated(passed, evaluated) {
  if (!isMeasuredNumber(passed) || !isMeasuredNumber(evaluated)) return UNMEASURED_LABEL;
  if (evaluated === 0) return UNMEASURED_LABEL;
  return `${Math.trunc(passed)}/${Math.trunc(evaluated)}`;
}

/**
 * @param {unknown} humanReadable
 * @param {unknown} total
 * @returns {string}
 */
export function formatArtifactReadabilityCounts(humanReadable, total) {
  if (!isMeasuredNumber(humanReadable) || !isMeasuredNumber(total)) return UNMEASURED_LABEL;
  return `${Math.trunc(humanReadable)}/${Math.trunc(total)}`;
}

/**
 * report_quality が未計測か（level / score_pct / 欠損）。
 * @param {unknown} reportQuality
 * @returns {boolean}
 */
export function isReportQualityUnmeasured(reportQuality) {
  if (reportQuality == null || typeof reportQuality !== 'object') return true;
  if (reportQuality.level === 'unmeasured') return true;
  if (reportQuality.score_pct === null || reportQuality.score_pct === undefined) return true;
  return false;
}

/**
 * 欠損・null を未計測オブジェクトへフォールバック（例外を投げない）。
 * @param {unknown} reportQuality
 * @returns {{
 *   score_pct: number | null,
 *   level: string,
 *   level_label: string,
 *   passed_checks: number,
 *   evaluated_checks: number,
 *   categories: Record<string, { score_pct: number | null }>,
 *   checks: unknown[],
 *   artifact_count: number | null,
 *   human_readable_artifact_count: number | null,
 * }}
 */
export function normalizeReportQuality(reportQuality) {
  if (reportQuality == null || typeof reportQuality !== 'object') {
    return {
      score_pct: null,
      level: 'unmeasured',
      level_label: UNMEASURED_LABEL,
      passed_checks: 0,
      evaluated_checks: 0,
      categories: {
        accuracy: { score_pct: null },
        decision_context: { score_pct: null },
        artifact_readability: { score_pct: null },
      },
      checks: [],
      artifact_count: null,
      human_readable_artifact_count: null,
    };
  }
  const categories =
    reportQuality.categories && typeof reportQuality.categories === 'object'
      ? reportQuality.categories
      : {};
  return {
    score_pct: isMeasuredNumber(reportQuality.score_pct) ? reportQuality.score_pct : null,
    level:
      typeof reportQuality.level === 'string' && reportQuality.level
        ? reportQuality.level
        : 'unmeasured',
    level_label:
      typeof reportQuality.level_label === 'string' && reportQuality.level_label
        ? reportQuality.level_label
        : reportQualityLevelLabel(reportQuality.level),
    passed_checks: isMeasuredNumber(reportQuality.passed_checks)
      ? Math.trunc(reportQuality.passed_checks)
      : 0,
    evaluated_checks: isMeasuredNumber(reportQuality.evaluated_checks)
      ? Math.trunc(reportQuality.evaluated_checks)
      : 0,
    categories: {
      accuracy: categories.accuracy ?? { score_pct: null },
      decision_context: categories.decision_context ?? { score_pct: null },
      artifact_readability: categories.artifact_readability ?? { score_pct: null },
    },
    checks: Array.isArray(reportQuality.checks) ? reportQuality.checks : [],
    artifact_count: isMeasuredNumber(reportQuality.artifact_count)
      ? Math.trunc(reportQuality.artifact_count)
      : null,
    human_readable_artifact_count: isMeasuredNumber(reportQuality.human_readable_artifact_count)
      ? Math.trunc(reportQuality.human_readable_artifact_count)
      : null,
  };
}

/**
 * @param {unknown} categories
 * @param {string} key
 * @returns {number | null}
 */
export function reportCategoryScorePct(categories, key) {
  if (!categories || typeof categories !== 'object') return null;
  const cat = categories[key];
  if (!cat || typeof cat !== 'object') return null;
  return isMeasuredNumber(cat.score_pct) ? cat.score_pct : null;
}

/**
 * パネル D 用グループ値（正確性・判断材料・Artifact 可読性）。未計測は null。
 * @param {unknown[]} conditions
 * @returns {Array<{ id: string, values: Array<number|null> }>}
 */
export function reportQualityPanelDGroups(conditions) {
  const list = Array.isArray(conditions) ? conditions : [];
  return list.map((c) => {
    const rq = normalizeReportQuality(c?.report_quality);
    const unmeasured = isReportQualityUnmeasured(rq);
    return {
      id: String(c?.condition_id ?? ''),
      values: unmeasured
        ? [null, null, null]
        : [
            reportCategoryScorePct(rq.categories, 'accuracy'),
            reportCategoryScorePct(rq.categories, 'decision_context'),
            reportCategoryScorePct(rq.categories, 'artifact_readability'),
          ],
    };
  });
}

/**
 * @param {unknown} status
 * @returns {string}
 */
export function reportCheckStatusLabel(status) {
  if (status === 'pass') return REPORT_CHECK_STATUS_LABELS.pass;
  if (status === 'fail') return REPORT_CHECK_STATUS_LABELS.fail;
  return REPORT_CHECK_STATUS_LABELS.unmeasured;
}

/**
 * @param {unknown} status
 * @returns {'ok' | 'danger' | 'muted'}
 */
export function reportCheckStatusTone(status) {
  return REPORT_CHECK_STATUS_TONES[status] ?? 'muted';
}

/**
 * http(s) のみ許可。javascript: 等は拒否。
 * @param {unknown} url
 * @returns {string | null}
 */
export function safeHttpUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return trimmed;
  } catch {
    return null;
  }
  return null;
}

/**
 * ダッシュボード再取得用クエリ。既存パラメータを維持しつつ report_rubric を付与。
 * @param {{
 *   mode?: string,
 *   scope?: string,
 *   project?: string | null,
 *   report_rubric?: string | null,
 * }} [params]
 * @returns {string}
 */
export function buildDashboardQuery(params = {}) {
  const q = new URLSearchParams();
  q.set('mode', params.mode ?? 'demo');
  q.set('scope', params.scope ?? 'all');
  if (params.project) q.set('project', params.project);
  if (typeof params.report_rubric === 'string' && params.report_rubric.trim()) {
    q.set('report_rubric', params.report_rubric.trim());
  }
  return q.toString();
}

/**
 * available_report_rubrics が空・欠損でも安全に配列を返す。
 * @param {unknown} available
 * @returns {Array<{ id: string, label: string, description: string, check_count: number | null }>}
 */
export function normalizeAvailableReportRubrics(available) {
  if (!Array.isArray(available)) return [];
  const out = [];
  for (const row of available) {
    if (!row || typeof row !== 'object') continue;
    if (typeof row.id !== 'string' || !row.id) continue;
    out.push({
      id: row.id,
      label: typeof row.label === 'string' && row.label ? row.label : row.id,
      description: typeof row.description === 'string' ? row.description : '',
      check_count: isMeasuredNumber(row.check_count) ? Math.trunc(row.check_count) : null,
    });
  }
  return out;
}

/**
 * @param {unknown} comparison
 * @param {string | null | undefined} [preferred]
 * @returns {string}
 */
export function resolveActiveReportRubricId(comparison, preferred) {
  const available = normalizeAvailableReportRubrics(
    comparison && typeof comparison === 'object'
      ? comparison.available_report_rubrics
      : null,
  );
  const active =
    comparison && typeof comparison === 'object' && typeof comparison.active_report_rubric === 'string'
      ? comparison.active_report_rubric
      : null;
  if (typeof preferred === 'string' && preferred && available.some((r) => r.id === preferred)) {
    return preferred;
  }
  if (active && (available.length === 0 || available.some((r) => r.id === active))) {
    return active;
  }
  if (available.length > 0) return available[0].id;
  return DEFAULT_UI_REPORT_RUBRIC_ID;
}

/**
 * 選択中ルール版の補助表示（description / check_count）。
 * @param {{ description?: string, check_count?: number | null } | null | undefined} rubric
 * @returns {string}
 */
export function formatReportRubricHint(rubric) {
  if (!rubric || typeof rubric !== 'object') return '';
  const desc = typeof rubric.description === 'string' ? rubric.description.trim() : '';
  const count = isMeasuredNumber(rubric.check_count) ? Math.trunc(rubric.check_count) : null;
  const countText = count == null ? '' : `チェック ${count} 件`;
  if (desc && countText) return `${desc}（${countText}）`;
  if (desc) return desc;
  return countText;
}
