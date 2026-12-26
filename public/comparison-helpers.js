/**
 * 条件比較タブ用の純粋関数（DOM / fetch 非依存）。
 * 未計測は null のまま扱い、0 埋めしない。
 */

export const UNMEASURED_LABEL = '未計測';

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
