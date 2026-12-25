/**
 * UI 表示用の純粋関数（DOM / fetch 非依存）。
 * スコア境界は src/scoring.js の severityFor と同じ: <15 danger / 15..18 warning / >=19 ok。
 */

export const PLACEMENT_LABELS = ['プロンプト必須', '仕組み化へ', '素で合格'];

export const ROLE_LABELS = {
  implementer: 'メイン実装者',
  reviewer: 'reviewer',
  verifier: 'verifier',
};

export const KIND_LABELS = {
  promote: '昇格',
  prune: '剪定',
  tier1_graduate: 'Tier1卒業',
};

/**
 * HTML 特殊文字をエスケープする。textContent が使えない場面専用。
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 軸スコア（0..25）から severity を返す。
 * @param {unknown} score
 * @returns {'danger' | 'warning' | 'ok'}
 */
export function severityForScore(score) {
  const n = typeof score === 'number' && Number.isFinite(score) ? score : 0;
  const s = n < 0 ? 0 : n > 25 ? 25 : n;
  if (s < 15) return 'danger';
  if (s <= 18) return 'warning';
  return 'ok';
}

/**
 * リフト値を表示用文字列にする。null/undefined は空文字。
 * @param {unknown} liftPt
 * @returns {string}
 */
export function formatLiftPt(liftPt) {
  if (liftPt === null || liftPt === undefined) return '';
  const n = typeof liftPt === 'number' && Number.isFinite(liftPt) ? Math.trunc(liftPt) : 0;
  const sign = n >= 0 ? '+' : '';
  return `${sign}${n}pt`;
}

/**
 * unified diff の1行を分類する。
 * @param {string} line
 * @returns {'file' | 'hunk' | 'add' | 'del' | 'ctx' | 'empty'}
 */
export function classifyDiffLine(line) {
  if (line == null || line === '') return 'empty';
  if (line.startsWith('--- ') || line.startsWith('+++ ')) return 'file';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'ctx';
}

/**
 * 文字数予算の使用率（0..100、上限超過時は 100 にクランプ）。
 * @param {number} current
 * @param {number} limit
 * @returns {number}
 */
export function charBudgetPercent(current, limit) {
  const cur = typeof current === 'number' && Number.isFinite(current) ? current : 0;
  const lim = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : 1;
  const pct = (cur / lim) * 100;
  if (pct < 0) return 0;
  if (pct > 100) return 100;
  return pct;
}

/**
 * 3役合計の平均を総合スコア（0..100）として返す。
 * @param {Record<string, number> | null | undefined} roleTotals
 * @returns {number | null}
 */
export function overallScoreFromTotals(roleTotals) {
  if (!roleTotals || typeof roleTotals !== 'object') return null;
  const values = ['implementer', 'reviewer', 'verifier']
    .map((role) => roleTotals[role])
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/**
 * approval_queue を表示順（promote → prune → tier1_graduate）で平坦化する。
 * @param {{ promote?: unknown[], prune?: unknown[], tier1_graduate?: unknown[] } | null | undefined} queue
 * @returns {object[]}
 */
export function flattenApprovalQueue(queue) {
  if (!queue || typeof queue !== 'object') return [];
  const out = [];
  for (const key of ['promote', 'prune', 'tier1_graduate']) {
    const list = queue[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && typeof item === 'object') out.push(item);
    }
  }
  return out;
}

/**
 * 自動テストバッジの見た目クラス。
 * @param {unknown} value
 * @returns {'pass' | 'fail' | 'skip' | 'unknown'}
 */
export function autoTestTone(value) {
  if (value === 'PASS') return 'pass';
  if (value === 'FAIL') return 'fail';
  if (value === 'SKIP') return 'skip';
  return 'unknown';
}

/**
 * 実機確認バッジの見た目クラス。
 * @param {unknown} value
 * @returns {'ui' | 'api' | 'none' | 'unknown'}
 */
export function liveCheckTone(value) {
  if (value === 'UI済') return 'ui';
  if (value === 'API済') return 'api';
  if (value === '未確認') return 'none';
  return 'unknown';
}

/**
 * 系列データから SVG polyline 用の座標列を計算する。
 * Y は 0..100 の合格率を想定。空系列は空配列。
 *
 * @param {Array<Record<string, unknown>>} series
 * @param {string} valueKey
 * @param {{ width?: number, height?: number, padding?: number }} [opts]
 * @returns {{ points: string, coords: Array<{ x: number, y: number, index: number, value: number }> }}
 */
export function seriesToSvgCoords(series, valueKey, opts = {}) {
  const width = opts.width ?? 640;
  const height = opts.height ?? 220;
  const padding = opts.padding ?? 28;
  const list = Array.isArray(series) ? series : [];
  const coords = [];

  if (list.length === 0) {
    return { points: '', coords };
  }

  const innerW = Math.max(1, width - padding * 2);
  const innerH = Math.max(1, height - padding * 2);
  const n = list.length;

  for (let i = 0; i < n; i += 1) {
    const raw = list[i]?.[valueKey];
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
    const clamped = value < 0 ? 0 : value > 100 ? 100 : value;
    const x = padding + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
    const y = padding + innerH - (clamped / 100) * innerH;
    coords.push({ x, y, index: i, value: clamped });
  }

  return {
    points: coords.map((c) => `${c.x.toFixed(2)},${c.y.toFixed(2)}`).join(' '),
    coords,
  };
}

/**
 * model_updated マーカーの X 座標（系列インデックス基準）。
 * @param {Array<{ model_updated?: boolean }>} series
 * @param {{ width?: number, padding?: number }} [opts]
 * @returns {Array<{ index: number, x: number }>}
 */
export function modelUpdateMarkerXs(series, opts = {}) {
  const width = opts.width ?? 640;
  const padding = opts.padding ?? 28;
  const list = Array.isArray(series) ? series : [];
  const n = list.length;
  if (n === 0) return [];
  const innerW = Math.max(1, width - padding * 2);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    if (list[i]?.model_updated !== true) continue;
    const x = padding + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
    out.push({ index: i, x });
  }
  return out;
}

/**
 * API エラーボディから表示用メッセージを取り出す。
 * @param {unknown} body
 * @param {string} [fallback]
 * @returns {string}
 */
export function errorMessageFromBody(body, fallback = 'リクエストに失敗しました') {
  if (body && typeof body === 'object' && body.error && typeof body.error === 'object') {
    const msg = body.error.message;
    if (typeof msg === 'string' && msg.trim()) return msg;
    const code = body.error.code;
    if (typeof code === 'string' && code.trim()) return code;
  }
  return fallback;
}

/**
 * 警告一覧の表示用にファイルパスを短くする（ベース名＋親1段）。
 * 絶対パスをそのまま UI 文字列定数に埋め込まないための整形。
 * @param {unknown} file
 * @returns {string}
 */
export function shortWarningFile(file) {
  const raw = String(file ?? '');
  if (!raw) return '(unknown)';
  const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 2) return parts.join('/') || raw;
  return parts.slice(-2).join('/');
}
