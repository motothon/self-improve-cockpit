import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { countChars } from './parsers/workspace.js';
import { stripBom } from './parsers/jsonl.js';
import { appendEvents, prepareEvent } from './run-log.js';
import { DEFAULT_CHAR_LIMIT } from './analytics.js';

const RULE_LINE = /^(\s*[-*]\s*)\[([A-Za-z0-9][A-Za-z0-9_.-]*)\](\s*)(.*)$/;
const ONE_IN_ONE_OUT_ACTIONS = new Set(['delete', 'compress', 'relocate']);

export class WriterError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   */
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'WriterError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function normalizeNewlines(text) {
  return stripBom(String(text ?? '')).replace(/\r\n?/g, '\n');
}

/** 原子的書き戻しと同じ形（BOM除去・LF・末尾 LF）に揃える。空文字はそのまま。 */
export function normalizeStoredText(text) {
  const normalized = normalizeNewlines(text);
  if (normalized === '' || normalized.endsWith('\n')) return normalized;
  return `${normalized}\n`;
}

/**
 * 変更前・変更後テキストから unified diff 文字列を生成する（外部依存なし）。
 */
export function generateUnifiedDiff(beforeText, afterText, { path = 'file' } = {}) {
  const beforeLines = normalizeNewlines(beforeText).split('\n');
  const afterLines = normalizeNewlines(afterText).split('\n');
  if (
    beforeLines.length === 1 &&
    beforeLines[0] === '' &&
    afterLines.length === 1 &&
    afterLines[0] === ''
  ) {
    return '';
  }

  const lcs = computeLcsTable(beforeLines, afterLines);
  const edits = backtrackLcs(beforeLines, afterLines, lcs);
  const hunks = groupHunks(edits);
  if (hunks.length === 0) return '';

  const normalizedPath = String(path).replace(/\\/g, '/');
  const out = [`--- a/${normalizedPath}`, `+++ b/${normalizedPath}`];
  for (const hunk of hunks) {
    out.push(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
    out.push(...hunk.lines);
  }
  return `${out.join('\n')}\n`;
}

function computeLcsTable(a, b) {
  const rows = a.length;
  const cols = b.length;
  const table = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) table[i][j] = table[i + 1][j + 1] + 1;
      else table[i][j] = Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table;
}

function backtrackLcs(a, b, table) {
  const edits = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      edits.push({ type: 'equal', line: a[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      edits.push({ type: 'delete', line: a[i] });
      i += 1;
    } else {
      edits.push({ type: 'insert', line: b[j] });
      j += 1;
    }
  }
  while (i < a.length) {
    edits.push({ type: 'delete', line: a[i] });
    i += 1;
  }
  while (j < b.length) {
    edits.push({ type: 'insert', line: b[j] });
    j += 1;
  }
  return edits;
}

function groupHunks(edits) {
  const CONTEXT = 3;
  const changedIndexes = [];
  for (let i = 0; i < edits.length; i += 1) {
    if (edits[i].type !== 'equal') changedIndexes.push(i);
  }
  if (changedIndexes.length === 0) return [];

  const ranges = [];
  let start = Math.max(0, changedIndexes[0] - CONTEXT);
  let end = Math.min(edits.length, changedIndexes[0] + CONTEXT + 1);
  for (let k = 1; k < changedIndexes.length; k += 1) {
    const nextStart = Math.max(0, changedIndexes[k] - CONTEXT);
    const nextEnd = Math.min(edits.length, changedIndexes[k] + CONTEXT + 1);
    if (nextStart <= end) end = nextEnd;
    else {
      ranges.push([start, end]);
      start = nextStart;
      end = nextEnd;
    }
  }
  ranges.push([start, end]);

  let oldLine = 1;
  let newLine = 1;
  const positions = edits.map((edit) => {
    const pos = { oldLine, newLine };
    if (edit.type === 'equal') {
      oldLine += 1;
      newLine += 1;
    } else if (edit.type === 'delete') oldLine += 1;
    else newLine += 1;
    return pos;
  });

  return ranges.map(([from, to]) => {
    const slice = edits.slice(from, to);
    let oldCount = 0;
    let newCount = 0;
    const lines = [];
    for (const edit of slice) {
      if (edit.type === 'equal') {
        lines.push(` ${edit.line}`);
        oldCount += 1;
        newCount += 1;
      } else if (edit.type === 'delete') {
        lines.push(`-${edit.line}`);
        oldCount += 1;
      } else {
        lines.push(`+${edit.line}`);
        newCount += 1;
      }
    }
    const first = positions[from] ?? { oldLine: 1, newLine: 1 };
    return {
      oldStart: oldCount === 0 ? Math.max(0, first.oldLine - 1) : first.oldLine,
      oldCount,
      newStart: newCount === 0 ? Math.max(0, first.newLine - 1) : first.newLine,
      newCount,
      lines,
    };
  });
}

/**
 * ルール行の削除・圧縮・追記・置換をテキスト上で行う純粋関数。
 */
export function mutateRulesText(text, mutation) {
  if (!mutation || typeof mutation !== 'object') {
    throw new WriterError(400, 'bad_request', 'mutation はオブジェクトである必要があります');
  }
  const action = mutation.action;
  const ruleId = mutation.rule_id;
  if (!ONE_IN_ONE_OUT_ACTIONS.has(action) && action !== 'upsert' && action !== 'append') {
    throw new WriterError(400, 'bad_request', `未知の mutation.action: ${JSON.stringify(action)}`);
  }
  if (typeof ruleId !== 'string' || ruleId.trim() === '') {
    throw new WriterError(400, 'bad_request', 'rule_id は必須の文字列です');
  }

  const normalized = normalizeNewlines(text);
  const lines = normalized.split('\n');
  const indexes = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = RULE_LINE.exec(lines[i]);
    if (m && m[2] === ruleId) indexes.push(i);
  }

  if (action === 'append') {
    if (indexes.length > 0) {
      throw new WriterError(400, 'rule_exists', `ルール ${ruleId} は既に存在します`);
    }
    const body = typeof mutation.text === 'string' ? mutation.text.trim() : '';
    if (!body) throw new WriterError(400, 'bad_request', 'append には text が必要です');
    const next = normalized.endsWith('\n') || normalized === '' ? normalized : `${normalized}\n`;
    return `${next}- [${ruleId}] ${body}\n`;
  }

  if (action === 'upsert') {
    const body = typeof mutation.text === 'string' ? mutation.text.trim() : '';
    if (!body) throw new WriterError(400, 'bad_request', 'upsert には text が必要です');
    if (indexes.length === 0) {
      const next = normalized.endsWith('\n') || normalized === '' ? normalized : `${normalized}\n`;
      return `${next}- [${ruleId}] ${body}\n`;
    }
    const out = lines.slice();
    for (const idx of indexes) {
      const m = RULE_LINE.exec(out[idx]);
      out[idx] = `${m[1]}[${ruleId}]${m[3]}${body}`;
    }
    return out.join('\n');
  }

  if (indexes.length === 0) {
    throw new WriterError(400, 'rule_not_found', `ルール ${ruleId} が見つかりません`);
  }

  if (action === 'compress') {
    const body = typeof mutation.text === 'string' ? mutation.text.trim() : '';
    if (!body) throw new WriterError(400, 'bad_request', 'compress には text（圧縮後本文）が必要です');
    const out = lines.slice();
    for (const idx of indexes) {
      const m = RULE_LINE.exec(out[idx]);
      out[idx] = `${m[1]}[${ruleId}]${m[3]}${body}`;
    }
    return out.join('\n');
  }

  // delete / relocate: ルール行を除去
  const remove = new Set(indexes);
  return lines.filter((_, i) => !remove.has(i)).join('\n');
}

/**
 * グローバルルール文字数ゲート。projected > limit のとき needs_one_in_one_out。
 * 境界: projected === limit は許可（needs=false）。
 */
export function evaluateCharGate({ beforeText, afterText, charLimit = DEFAULT_CHAR_LIMIT } = {}) {
  const limit =
    typeof charLimit === 'number' && Number.isFinite(charLimit) && charLimit > 0
      ? Math.trunc(charLimit)
      : DEFAULT_CHAR_LIMIT;
  // 実ファイル書き込みと同じ正規化後の文字数でゲートする
  const current_chars = countChars(normalizeStoredText(beforeText ?? ''));
  const projected_chars = countChars(normalizeStoredText(afterText ?? ''));
  return {
    current_chars,
    projected_chars,
    limit,
    needs_one_in_one_out: projected_chars > limit,
    char_delta: projected_chars - current_chars,
  };
}

function tryRealpath(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * 未作成の多段パスも含め、存在する最深の祖先を realpath し、残りセグメントを再結合する。
 * シンボリックリンクは必ず解決後の実体パスになる。解決不能なら null。
 */
export function resolveSafeTarget(targetPath) {
  if (typeof targetPath !== 'string' || targetPath.trim() === '') return null;
  if (targetPath.includes('\0')) return null;

  const resolved = resolve(targetPath);
  const missing = [];
  let cursor = resolved;
  for (;;) {
    const real = tryRealpath(cursor);
    if (real !== null) {
      return missing.length === 0 ? real : join(real, ...missing);
    }
    const parent = dirname(cursor);
    if (parent === cursor) return null;
    missing.unshift(basename(cursor));
    cursor = parent;
  }
}

/**
 * 書き込み先が許可ルート（ファイルそのもの、またはディレクトリ配下）かを判定する。
 * 判定は realpath 解決後の safeTarget のみで行い、字面パスの前方一致は使わない。
 */
export function isAllowedWritePath(targetPath, allowedRoots = []) {
  if (typeof targetPath !== 'string' || targetPath.trim() === '') return false;
  if (targetPath.includes('\0')) return false;

  const safeTarget = resolveSafeTarget(targetPath);
  if (safeTarget === null) return false;

  for (const root of allowedRoots) {
    if (typeof root !== 'string' || root.trim() === '') continue;
    const resolvedRoot = resolve(root);
    const realRoot = tryRealpath(resolvedRoot);
    if (realRoot === null) continue;
    let st = null;
    try {
      st = statSync(realRoot);
    } catch {
      st = null;
    }
    if (st?.isFile()) {
      if (safeTarget === realRoot) return true;
      continue;
    }
    const prefix = realRoot.endsWith(sep) ? realRoot : realRoot + sep;
    if (safeTarget === realRoot || safeTarget.startsWith(prefix)) return true;
  }
  return false;
}

export function assertAllowedWritePath(targetPath, allowedRoots) {
  if (!isAllowedWritePath(targetPath, allowedRoots)) {
    throw new WriterError(403, 'forbidden_path', `許可されていない書き込み先です: ${targetPath}`);
  }
}

/**
 * 一時ファイル経由の原子的書き戻し。失敗時は対象ファイルを変更しない。
 */
export function atomicWriteFile(targetPath, contents) {
  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${basename(targetPath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const payload = normalizeStoredText(contents);
  try {
    writeFileSync(tmp, payload, 'utf8');
    renameSync(tmp, targetPath);
  } catch (err) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}

/**
 * decision イベントを対象リポジトリの runs/ へ 1 行追記する。
 */
export function appendDecisionLog(runsDir, eventFields, { now = () => new Date() } = {}) {
  const event = prepareEvent(
    {
      category: 'work',
      domain_tag: 'rules',
      model_version: 'n/a',
      rubric_version: 'v1.0',
      blame: 'agent',
      event_type: 'decision',
      ...eventFields,
    },
    { now },
  );
  return appendEvents(runsDir, [event]);
}

function readTextIfExists(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * 承認キューの提案から、対象ファイルの変更前/変更後テキストを組み立てる。
 */
export function buildProposalChange(proposal, { globalRulesPath, globalRulesText } = {}) {
  if (!proposal || typeof proposal !== 'object') {
    throw new WriterError(404, 'not_found', '提案が見つかりません');
  }
  const target_path = globalRulesPath;
  if (typeof target_path !== 'string' || target_path === '') {
    throw new WriterError(400, 'bad_request', 'global_rules_path が設定されていません');
  }
  const beforeText =
    globalRulesText != null ? String(globalRulesText) : (readTextIfExists(target_path) ?? '');
  const kind = proposal.kind;
  const ruleId = proposal.target_rule_id;

  let afterText = beforeText;
  if (kind === 'prune' || kind === 'tier1_graduate') {
    if (!ruleId) throw new WriterError(400, 'bad_request', '提案に target_rule_id がありません');
    afterText = mutateRulesText(beforeText, { action: 'delete', rule_id: ruleId });
  } else if (kind === 'promote') {
    const promoteId = ruleId || `R-${String(proposal.lesson_id ?? 'new').replace(/[^A-Za-z0-9._-]/g, '')}`;
    const note =
      typeof proposal.expected_effect === 'string' && proposal.expected_effect
        ? proposal.expected_effect
        : `${proposal.tag ?? proposal.lesson_id ?? promoteId} の再発を防ぐ`;
    const lines = normalizeNewlines(beforeText).split('\n');
    let found = false;
    const next = lines.map((line) => {
      const m = RULE_LINE.exec(line);
      if (!m || m[2] !== promoteId) return line;
      found = true;
      const body = m[4];
      if (body.includes('【昇格】')) return line;
      return `${m[1]}[${promoteId}]${m[3]}${body} 【昇格】${note}`;
    });
    afterText = found
      ? next.join('\n')
      : mutateRulesText(beforeText, { action: 'append', rule_id: promoteId, text: note });
  } else {
    throw new WriterError(400, 'bad_request', `未知の提案 kind: ${JSON.stringify(kind)}`);
  }

  return {
    proposal,
    target_path,
    beforeText,
    afterText,
    rule_id: ruleId ?? proposal.lesson_id ?? null,
  };
}

/**
 * 1-in 1-out 対策を提案後テキストへ適用する。
 */
export function applyOneInOneOut(text, oneInOneOut) {
  if (oneInOneOut == null) return text;
  if (typeof oneInOneOut !== 'object' || Array.isArray(oneInOneOut)) {
    throw new WriterError(400, 'bad_request', 'one_in_one_out はオブジェクトである必要があります');
  }
  const action = oneInOneOut.action;
  if (!ONE_IN_ONE_OUT_ACTIONS.has(action)) {
    throw new WriterError(
      400,
      'bad_request',
      'one_in_one_out.action は delete | compress | relocate のいずれかである必要があります',
    );
  }
  return mutateRulesText(text, {
    action,
    rule_id: oneInOneOut.rule_id,
    text: oneInOneOut.text ?? oneInOneOut.compressed_text,
  });
}

/**
 * プレビュー結果を組み立てる。
 */
export function previewChange(change, { charLimit = DEFAULT_CHAR_LIMIT } = {}) {
  const gate = evaluateCharGate({
    beforeText: change.beforeText,
    afterText: change.afterText,
    charLimit,
  });
  const diff = generateUnifiedDiff(change.beforeText, change.afterText, {
    path: basename(change.target_path || 'file'),
  });
  return {
    ...gate,
    diff,
    target_path: change.target_path,
    rule_id: change.rule_id,
    proposal_id: change.proposal?.id ?? null,
  };
}

function resolveRunsDirForProposal(proposal, repoPaths) {
  const projects = Array.isArray(proposal?.projects) ? proposal.projects : [];
  const repos = Array.isArray(repoPaths) ? repoPaths.filter((p) => typeof p === 'string' && p) : [];
  for (const projectId of projects) {
    const match = repos.find((repo) => basename(resolve(repo)) === projectId || repo.includes(projectId));
    if (match) return join(resolve(match), 'runs');
  }
  if (repos.length > 0) return join(resolve(repos[0]), 'runs');
  throw new WriterError(400, 'bad_request', 'decision ログ先の repo_paths がありません');
}

export function allowedRootsFromConfig(config) {
  const roots = [];
  if (typeof config?.global_rules_path === 'string' && config.global_rules_path) {
    roots.push(config.global_rules_path);
  }
  if (Array.isArray(config?.repo_paths)) {
    for (const p of config.repo_paths) {
      if (typeof p === 'string' && p) roots.push(p);
    }
  }
  return roots;
}

/**
 * 人間承認後の書き戻し。
 * mode=demo は FS 無変更で仮想結果を返す。
 * mode=live は許可パス内のみ原子的書き込み＋ decision 追記。
 */
export function applyChange({
  change,
  mode = 'demo',
  one_in_one_out = null,
  note = null,
  charLimit = DEFAULT_CHAR_LIMIT,
  config = {},
  target_path: targetPathOverride = null,
  now = () => new Date(),
} = {}) {
  if (mode !== 'demo' && mode !== 'live') {
    throw new WriterError(400, 'bad_request', 'mode は demo | live である必要があります');
  }

  const target_path = targetPathOverride ?? change.target_path;
  if (typeof target_path !== 'string' || target_path.trim() === '') {
    throw new WriterError(400, 'bad_request', 'target_path がありません');
  }

  const roots = allowedRootsFromConfig(config);
  assertAllowedWritePath(target_path, roots);

  let finalText = change.afterText;
  let replaced_rule_id = null;
  if (one_in_one_out != null) {
    finalText = applyOneInOneOut(finalText, one_in_one_out);
    replaced_rule_id = one_in_one_out.rule_id ?? null;
  }

  const gate = evaluateCharGate({
    beforeText: change.beforeText,
    afterText: finalText,
    charLimit,
  });
  if (gate.needs_one_in_one_out) {
    throw new WriterError(
      400,
      'char_limit_exceeded',
      `書き戻し後の文字数 ${gate.projected_chars} が上限 ${gate.limit} を超えています。one_in_one_out（delete|compress|relocate）で解消してください`,
    );
  }

  const storedAfter = normalizeStoredText(finalText);
  const diff = generateUnifiedDiff(normalizeStoredText(change.beforeText), storedAfter, {
    path: basename(target_path),
  });

  if (mode === 'demo') {
    return {
      applied: true,
      dry_run: true,
      mode,
      diff,
      target_path,
      projected_chars: gate.projected_chars,
      current_chars: gate.current_chars,
      limit: gate.limit,
      needs_one_in_one_out: false,
      char_delta: gate.char_delta,
      replaced_rule_id,
    };
  }

  // 書き込み前に decision 先とイベント検証を済ませ、失敗時はファイルを触らない
  const proposal = change.proposal ?? {};
  const runsDir = resolveRunsDirForProposal(proposal, config.repo_paths);
  const decisionAction =
    proposal.kind === 'promote' || proposal.kind === 'prune' || proposal.kind === 'tier1_graduate'
      ? proposal.kind
      : 'defer';
  const project_id =
    (Array.isArray(proposal.projects) && proposal.projects[0]) ||
    (Array.isArray(config.repo_paths) && config.repo_paths[0]
      ? basename(resolve(config.repo_paths[0]))
      : 'demo-web-app');
  const wave_id = `decision-${String(proposal.id ?? 'manual').replace(/[^A-Za-z0-9._-]+/g, '-')}`;
  const decisionEvent = prepareEvent(
    {
      category: 'work',
      domain_tag: 'rules',
      model_version: 'n/a',
      rubric_version: 'v1.0',
      blame: 'agent',
      event_type: 'decision',
      project_id,
      wave_id,
      rule_id: change.rule_id ?? proposal.target_rule_id ?? 'unknown',
      action: decisionAction,
      char_delta: gate.char_delta,
      replaced_rule_id: replaced_rule_id ?? undefined,
      note: note ?? proposal.expected_effect ?? '',
    },
    { now },
  );

  assertAllowedWritePath(target_path, roots);
  atomicWriteFile(target_path, storedAfter);
  appendEvents(runsDir, [decisionEvent]);

  return {
    applied: true,
    dry_run: false,
    mode,
    diff,
    target_path,
    projected_chars: gate.projected_chars,
    current_chars: gate.current_chars,
    limit: gate.limit,
    needs_one_in_one_out: false,
    char_delta: gate.char_delta,
    replaced_rule_id,
    decision_runs_dir: runsDir,
  };
}

