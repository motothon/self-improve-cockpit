import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { COMMON_KEYS, STRING_KEYS, isIso8601, validateEvent, validatePathSegment } from './schema.js';

export class RunLogError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = 'RunLogError';
    this.exitCode = exitCode;
  }
}

const FLAG_ONLY = new Set(['stdin', 'dry-run', 'help']);
const OPTION_KEYS = new Set(['runs-dir', 'json', 'set']);

export const USAGE = `使い方:
  node scripts/log-run.mjs --project-id <id> --wave-id <id> --category work|bench \\
    --domain-tag <tag> --model-version <v> --rubric-version v1.0 --blame agent|pl_brief|env \\
    --event-type <type> [--ts <ISO-8601>] [--<field> <value> ...]
  node scripts/log-run.mjs --stdin < event.json     # JSON オブジェクト（複数は JSONL 可）を標準入力から受け取る
  node scripts/log-run.mjs --json '{"project_id": "...", ...}'

オプション:
  --runs-dir <dir>   出力先 runs ディレクトリ（既定: カレントの ./runs）
  --set key=value    任意フィールドを追加（繰り返し可）
  --dry-run          検証のみ行い、ファイルへは書き込まない
  --help             このヘルプを表示

event_type: outcome | role_metrics | ablation | mini_bench | decision | verification | condition_run
condition_run の例:
  --event-type condition_run --condition-id exp-1-base --is-baseline true \\
    --quality '{"f2p_passed":3,"f2p_total":4,"diff_branch_coverage":72}' \\
    --cost '{"duration_sec":120,"tokens_total":45000}' --hygiene '{"unwanted_files":[]}' \\
    --compaction-count 0 \\
    --treatment '{"activations":[{"kind":"role","name":"reviewer","count":0}]}' \\
    --report-evidence '{"claimed_tests":["parse empty"],"actual_tests_passed":["parse empty"],"ci_status":"passed","claimed_ci_status":"passed","artifacts":[{"name":"coverage.html","kind":"branch_coverage","format":"html","human_readable":true,"has_summary":true}]}'
--compaction-count <整数> は hygiene.compaction_count に出力（未指定時は出力しない／0 埋めしない）
--report-evidence <json> は condition_run の生データ原本 report_evidence を出力（未指定時は出力しない／0 埋めしない）
  ci_status / claimed_ci_status: passed | failed | pending | unknown
  artifacts[].kind: test_detail | branch_coverage | mutation | summary | other
  artifacts[].format: html | markdown | json | xml | text | other
ts を省略すると現在時刻（ISO-8601）を補完し、
runs/YYYY-MM-DD_<project_id>_<wave_id>.jsonl へ 1 行追記します。
終了コード: 0 成功 / 1 検証エラー・書き込み拒否 / 2 使い方の誤り`;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** CLI の --compaction-count を hygiene.compaction_count へ移す（未指定時は触らない）。 */
function nestCompactionCount(event) {
  if (!Object.prototype.hasOwnProperty.call(event, 'compaction_count')) return event;
  const count = event.compaction_count;
  const next = { ...event };
  // undefined/null だけ {} を補う。配列・プリミティブ等の不正値はそのまま残し validateHygieneAxis に拒否させる。
  if (next.hygiene === undefined || next.hygiene === null) {
    delete next.compaction_count;
    next.hygiene = { compaction_count: count };
  } else if (isPlainObject(next.hygiene)) {
    delete next.compaction_count;
    next.hygiene = { ...next.hygiene, compaction_count: count };
  }
  return next;
}

function toSnake(key) {
  return key.replace(/-/g, '_');
}

function coerce(key, value) {
  if (STRING_KEYS.has(key)) return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (/^[[{]/.test(value)) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

export function parseCliArgs(argv) {
  const opts = { fields: {}, runsDir: null, json: null, stdin: false, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) throw new RunLogError(`解釈できない引数です: ${token}`, 2);
    let name = token.slice(2);
    let value;
    const eq = name.indexOf('=');
    if (eq >= 0) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (name === '') throw new RunLogError('空のオプション名です', 2);
    if (FLAG_ONLY.has(name)) {
      if (value !== undefined) throw new RunLogError(`--${name} は値を取りません`, 2);
      if (name === 'stdin') opts.stdin = true;
      else if (name === 'dry-run') opts.dryRun = true;
      else opts.help = true;
      continue;
    }
    if (value === undefined) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new RunLogError(`--${name} に値がありません`, 2);
      value = next;
      i += 1;
    }
    if (name === 'runs-dir') opts.runsDir = value;
    else if (name === 'json') opts.json = value;
    else if (name === 'set') {
      const idx = value.indexOf('=');
      if (idx <= 0) throw new RunLogError(`--set は key=value 形式で指定してください: ${value}`, 2);
      const key = value.slice(0, idx);
      opts.fields[key] = coerce(key, value.slice(idx + 1));
    } else if (OPTION_KEYS.has(name)) {
      throw new RunLogError(`--${name} を解釈できません`, 2);
    } else {
      const key = toSnake(name);
      opts.fields[key] = coerce(key, value);
    }
  }
  return opts;
}

function parseJsonText(text, label) {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (trimmed === '') throw new RunLogError(`${label} が空です`, 2);
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const events = [];
    const lines = trimmed.split(/\r\n|\n|\r/);
    lines.forEach((line, idx) => {
      if (line.trim() === '') return;
      try {
        events.push(JSON.parse(line));
      } catch (err) {
        throw new RunLogError(`${label} の ${idx + 1} 行目を JSON として解釈できません: ${err.message}`, 2);
      }
    });
    return events;
  }
  return Array.isArray(parsed) ? parsed : [parsed];
}

function orderKeys(event) {
  const ordered = {};
  for (const key of COMMON_KEYS) if (key in event) ordered[key] = event[key];
  for (const key of Object.keys(event)) if (!(key in ordered)) ordered[key] = event[key];
  return ordered;
}

/**
 * 生のイベントに ts を補完し、検証したうえで正規化する。問題があれば RunLogError を投げる。
 */
export function prepareEvent(raw, { now = () => new Date() } = {}) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RunLogError('イベントは JSON オブジェクトである必要があります');
  }
  let event = { ...raw };
  if (event.ts === undefined || event.ts === null || event.ts === '') event.ts = now().toISOString();
  event = nestCompactionCount(event);
  const errors = [];
  for (const key of ['project_id', 'wave_id']) {
    if (event[key] === undefined || event[key] === null || event[key] === '') {
      errors.push(`必須キー ${key} がありません`);
      continue;
    }
    const problem = validatePathSegment(key, event[key]);
    if (problem) errors.push(problem);
  }
  for (const message of validateEvent(event)) {
    if (!errors.includes(message)) errors.push(message);
  }
  if (errors.length > 0) throw new RunLogError(errors.join('\n'));
  return orderKeys(event);
}

export function resolveRunPath(runsDir, event) {
  if (!isIso8601(event.ts)) throw new RunLogError('ts が ISO-8601 形式ではありません');
  const date = event.ts.slice(0, 10);
  const root = resolve(runsDir);
  const target = resolve(root, `${date}_${event.project_id}_${event.wave_id}.jsonl`);
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.includes('/') || rel.includes('\\')) {
    throw new RunLogError(`runs ディレクトリの外へは書き込めません: ${rel}`);
  }
  return target;
}

function endsWithNewline(path) {
  if (!existsSync(path)) return true;
  const { size } = statSync(path);
  if (size === 0) return true;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(1);
    readSync(fd, buf, 0, 1, size - 1);
    return buf[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
}

/**
 * 検証済みイベントを Wave ごとの JSONL へ追記する。すべて検証が通った後にのみ書き込む。
 * 戻り値: [{ path, count }]
 */
export function appendEvents(runsDir, events) {
  const byPath = new Map();
  for (const event of events) {
    const path = resolveRunPath(runsDir, event);
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path).push(event);
  }
  const results = [];
  mkdirSync(resolve(runsDir), { recursive: true });
  for (const [path, list] of byPath) {
    const prefix = endsWithNewline(path) ? '' : '\n';
    appendFileSync(path, prefix + list.map((e) => `${JSON.stringify(e)}\n`).join(''), 'utf8');
    results.push({ path, count: list.length });
  }
  return results;
}

/**
 * CLI 本体。io: { cwd, readStdin, now }。成功時は { lines } を返し、失敗時は RunLogError を投げる。
 */
export function runLogCommand(argv, io = {}) {
  const cwd = io.cwd ?? process.cwd();
  const opts = parseCliArgs(argv);
  if (opts.help) return { lines: [USAGE], help: true };
  if (opts.stdin && opts.json !== null) throw new RunLogError('--stdin と --json は同時に指定できません', 2);

  let bases;
  if (opts.stdin) {
    if (!io.readStdin) throw new RunLogError('標準入力を読み取れません', 2);
    bases = parseJsonText(io.readStdin(), '標準入力');
  } else if (opts.json !== null) {
    bases = parseJsonText(opts.json, '--json');
  } else if (Object.keys(opts.fields).length > 0) {
    bases = [{}];
  } else {
    throw new RunLogError('イベントが指定されていません（--help で使い方を表示）', 2);
  }

  const events = bases.map((base, idx) => {
    const prefix = bases.length > 1 ? `イベント ${idx + 1} 件目: ` : '';
    if (base === null || typeof base !== 'object' || Array.isArray(base)) {
      throw new RunLogError(`${prefix}イベントは JSON オブジェクトである必要があります`);
    }
    try {
      return prepareEvent({ ...base, ...opts.fields }, { now: io.now });
    } catch (err) {
      if (err instanceof RunLogError) throw new RunLogError(prefix + err.message, err.exitCode);
      throw err;
    }
  });

  const runsDir = opts.runsDir ? resolve(cwd, opts.runsDir) : join(cwd, 'runs');
  if (opts.dryRun) {
    const paths = new Set(events.map((e) => resolveRunPath(runsDir, e)));
    return { lines: [`検証 OK（dry-run）: ${events.length} 件 → ${[...paths].join(', ')}`] };
  }
  const results = appendEvents(runsDir, events);
  return { lines: results.map((r) => `${r.count} 件を追記しました: ${r.path}`) };
}
