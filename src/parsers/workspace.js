import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonlFile, stripBom } from './jsonl.js';
import { parseLegacyTsvFile } from './legacy-tsv.js';
import { parseLegacyMdFile } from './legacy-md.js';

export const DEMO_DATA_DIR = resolve(fileURLToPath(new URL('../../demo-data', import.meta.url)));

const RUN_FILE_PATTERN = /^\d{4}-\d{2}-\d{2}_.+_.+\.jsonl$/;
const LEGACY_TSV_NAMES = new Set(['improvement-log.tsv']);
const LEGACY_MD_NAMES = new Set(['benchmark.md', 'trial-eval.md']);
const RULE_ITEM = /^\s*[-*]\s*\[([A-Za-z0-9][A-Za-z0-9_.-]*)\]\s*(.+?)\s*$/;
const MAX_SCAN_DEPTH = 3;
const SKIP_DIRS = new Set(['node_modules', 'runs']);

/**
 * ルール文字数の実測。BOM を除き、改行を LF に正規化したうえで Unicode コードポイント数を数える。
 */
export function countChars(text) {
  return Array.from(stripBom(String(text)).replace(/\r\n?/g, '\n')).length;
}

function safeStat(path) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function safeReadDir(path) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    return null;
  }
}

function extractRuleItems(text) {
  const items = [];
  const lines = stripBom(text).split(/\r\n|\n|\r/);
  lines.forEach((line, idx) => {
    const m = RULE_ITEM.exec(line);
    if (m) items.push({ id: m[1], text: m[2], line: idx + 1 });
  });
  return items;
}

function readRuleFile(path, scope, repo, warnings) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    warnings.push({ file: path, line: 0, message: `ルールファイルを読み込めません: ${err.code ?? err.message}` });
    return null;
  }
  return {
    scope,
    repo,
    path,
    name: basename(path),
    chars: countChars(text),
    items: extractRuleItems(text),
  };
}

function isRuleFileName(name) {
  return /\.(md|mdc)$/i.test(name);
}

function listFiles(dir, predicate) {
  const entries = safeReadDir(dir);
  if (!entries) return [];
  return entries
    .filter((e) => e.isFile() && predicate(e.name))
    .map((e) => join(dir, e.name))
    .sort();
}

function loadGlobalRules(globalRulesPath, rules, warnings) {
  const st = safeStat(globalRulesPath);
  if (!st) {
    warnings.push({ file: globalRulesPath, line: 0, message: 'グローバルルールのパスが存在しません' });
    return;
  }
  const files = st.isDirectory() ? listFiles(globalRulesPath, isRuleFileName) : [globalRulesPath];
  if (files.length === 0) {
    warnings.push({ file: globalRulesPath, line: 0, message: 'グローバルルールのディレクトリにルールファイル（.md/.mdc）がありません' });
    return;
  }
  for (const file of files) {
    const rule = readRuleFile(file, 'global', null, warnings);
    if (rule) rules.push(rule);
  }
}

function findLegacyFiles(root, depth = 0, found = { tsv: [], md: [] }) {
  const entries = safeReadDir(root);
  if (!entries) return found;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(root, entry.name);
    if (entry.isFile()) {
      if (LEGACY_TSV_NAMES.has(entry.name)) found.tsv.push(full);
      else if (LEGACY_MD_NAMES.has(entry.name)) found.md.push(full);
    } else if (entry.isDirectory() && depth < MAX_SCAN_DEPTH && !entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) {
      findLegacyFiles(full, depth + 1, found);
    }
  }
  return found;
}

function checkRunFileName(file, records, warnings) {
  const name = basename(file);
  if (!RUN_FILE_PATTERN.test(name)) {
    warnings.push({
      file,
      line: 0,
      message: 'ファイル名が runs/YYYY-MM-DD_<project_id>_<wave_id>.jsonl の規約に合っていません',
    });
    return;
  }
  const stem = name.slice(0, -'.jsonl'.length);
  const mismatch = records.find((r) => !stem.endsWith(`_${r.project_id}_${r.wave_id}`));
  if (mismatch) {
    warnings.push({
      file,
      line: mismatch._source.line,
      message: 'ファイル名と project_id / wave_id が一致しないレコードがあります',
    });
  }
}

function loadRepo(repoPath, out) {
  const st = safeStat(repoPath);
  if (!st) {
    out.warnings.push({ file: repoPath, line: 0, message: 'リポジトリのパスが存在しません' });
    return;
  }
  if (!st.isDirectory()) {
    out.warnings.push({ file: repoPath, line: 0, message: 'リポジトリのパスがディレクトリではありません' });
    return;
  }
  const hint = basename(resolve(repoPath));
  let found = 0;

  const runsDir = join(repoPath, 'runs');
  for (const file of listFiles(runsDir, (n) => n.toLowerCase().endsWith('.jsonl'))) {
    found += 1;
    const parsed = parseJsonlFile(file);
    out.records.push(...parsed.records);
    out.warnings.push(...parsed.warnings);
    checkRunFileName(file, parsed.records, out.warnings);
  }

  const legacy = findLegacyFiles(repoPath);
  for (const file of legacy.tsv) {
    found += 1;
    const parsed = parseLegacyTsvFile(file, { projectIdHint: hint });
    out.records.push(...parsed.records);
    out.warnings.push(...parsed.warnings);
  }
  for (const file of legacy.md) {
    found += 1;
    const parsed = parseLegacyMdFile(file, { projectIdHint: hint });
    out.benchmarks.push(...parsed.benchmarks.map((b) => ({ ...b, repo: repoPath })));
    out.warnings.push(...parsed.warnings);
  }

  const ruleFiles = [
    ...['AGENTS.md', 'CLAUDE.md'].map((n) => join(repoPath, n)).filter((p) => safeStat(p)?.isFile()),
    ...listFiles(join(repoPath, '.cursor', 'rules'), isRuleFileName),
  ];
  for (const file of ruleFiles) {
    found += 1;
    const rule = readRuleFile(file, 'repo', repoPath, out.warnings);
    if (rule) out.rules.push(rule);
  }

  if (found === 0) {
    out.warnings.push({ file: repoPath, line: 0, message: '読み込めるデータ（runs/*.jsonl・v0 ログ・ルールファイル）が見つかりません' });
  }
}

function tsValue(record) {
  if (!record.ts) return Number.NEGATIVE_INFINITY;
  const t = Date.parse(record.ts);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * グローバルルールと複数リポジトリを横断して読み込む。
 * 存在しないパス・空ディレクトリ・壊れたファイルは例外にせず warnings として返す。
 * 戻り値: { records, rules, benchmarks, warnings }
 */
export function loadWorkspace(config = {}) {
  const globalRulesPath = config.globalRulesPath ?? config.global_rules_path ?? null;
  const repoPaths = config.repoPaths ?? config.repo_paths ?? [];
  const out = { records: [], rules: [], benchmarks: [], warnings: [] };

  if (typeof globalRulesPath === 'string' && globalRulesPath !== '') {
    loadGlobalRules(globalRulesPath, out.rules, out.warnings);
  }

  const seen = new Set();
  for (const repoPath of Array.isArray(repoPaths) ? repoPaths : []) {
    if (typeof repoPath !== 'string' || repoPath === '') {
      out.warnings.push({ file: String(repoPath), line: 0, message: 'リポジトリのパスが不正です' });
      continue;
    }
    const key = resolve(repoPath);
    if (seen.has(key)) continue;
    seen.add(key);
    loadRepo(repoPath, out);
  }

  out.records = out.records
    .map((record, order) => ({ record, order }))
    .sort((a, b) => tsValue(a.record) - tsValue(b.record) || a.order - b.order)
    .map(({ record }) => record);
  return out;
}

export function demoWorkspaceConfig() {
  return {
    globalRulesPath: join(DEMO_DATA_DIR, 'global-rules.md'),
    repoPaths: ['demo-web-app', 'bench-parser', 'bench-docs-tool'].map((name) => join(DEMO_DATA_DIR, 'repos', name)),
  };
}

export function loadDemoWorkspace() {
  return loadWorkspace(demoWorkspaceConfig());
}
