import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { splitLines } from './jsonl.js';

const KEY_ALIASES = {
  run_id: 'run_id',
  run: 'run_id',
  project_id: 'project_id',
  project: 'project_id',
  repo: 'project_id',
  base_sha: 'base_sha',
  base: 'base_sha',
  before_sha: 'base_sha',
  after_sha: 'after_sha',
  after: 'after_sha',
  head_sha: 'after_sha',
  n: 'n',
  pass_before: 'pass_before',
  before_pass: 'pass_before',
  pass_after: 'pass_after',
  after_pass: 'pass_after',
  blind: 'blind',
  model_version: 'model_version',
  model: 'model_version',
};

const NUMERIC_KEYS = new Set(['n', 'pass_before', 'pass_after']);

function normalizeKey(name) {
  return name.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function parseScalar(value) {
  const v = value.trim();
  if (v === '') return '';
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    return v.slice(1, -1);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) {
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => parseScalar(s))
      .filter((s) => s !== '');
  }
  return v;
}

/**
 * 先頭の YAML フロントマター（`---` で囲まれた key: value のフラットな記述）を抽出する。
 * 戻り値: { data, bodyStartLine, unclosed } 。フロントマターが無ければ data は null。
 */
export function extractFrontMatter(lines) {
  let first = 0;
  while (first < lines.length && lines[first].trim() === '') first += 1;
  if (first >= lines.length || lines[first].trim() !== '---') {
    return { data: null, bodyStartLine: 0, unclosed: false, skipped: [] };
  }
  let end = -1;
  for (let i = first + 1; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (t === '---' || t === '...') {
      end = i;
      break;
    }
  }
  if (end === -1) return { data: null, bodyStartLine: 0, unclosed: true, skipped: [] };
  const data = {};
  const skipped = [];
  for (let i = first + 1; i < end; i += 1) {
    const raw = lines[i];
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue;
    const m = /^([^\s:#][^:]*?)\s*:\s*(.*)$/.exec(raw);
    if (!m) {
      skipped.push(i + 1);
      continue;
    }
    data[m[1]] = parseScalar(m[2]);
  }
  return { data, bodyStartLine: end + 1, unclosed: false, skipped };
}

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

const SEPARATOR_ROW = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** 本文中で最初に現れる Markdown テーブルを抽出する（コードフェンス内は無視）。 */
export function extractFirstTable(lines, startLine = 0) {
  let inFence = false;
  for (let i = startLine; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (/^(```|~~~)/.test(t)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (!t.includes('|') || i + 1 >= lines.length) continue;
    const sep = lines[i + 1];
    if (!sep.includes('-') || !SEPARATOR_ROW.test(sep) || !sep.includes('|')) continue;
    const headers = splitRow(lines[i]);
    const seen = new Map();
    const keys = headers.map((h, idx) => {
      const base = h === '' ? `col${idx + 1}` : h;
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base}_${count + 1}`;
    });
    const rows = [];
    let j = i + 2;
    for (; j < lines.length; j += 1) {
      const row = lines[j];
      if (row.trim() === '' || !row.includes('|')) break;
      const cells = splitRow(row);
      const obj = {};
      keys.forEach((k, idx) => {
        obj[k] = cells[idx] ?? '';
      });
      rows.push(obj);
    }
    return { headers: keys, rows, line: i + 1 };
  }
  return null;
}

function canonicalize(data) {
  const meta = {};
  for (const [rawKey, value] of Object.entries(data)) {
    const canonical = KEY_ALIASES[normalizeKey(rawKey)];
    if (!canonical || meta[canonical] !== undefined) continue;
    if (NUMERIC_KEYS.has(canonical) && typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
      meta[canonical] = Number(value);
    } else {
      meta[canonical] = value;
    }
  }
  return meta;
}

function fallbackExtract(lines, endLine) {
  const data = {};
  const pattern = /^\s*(?:[-*+]\s+)?\**\s*([A-Za-z_][A-Za-z0-9_ -]*?)\s*\**\s*[:：]\s*\**\s*(.+?)\s*$/;
  for (let i = 0; i < endLine; i += 1) {
    const m = pattern.exec(lines[i]);
    if (!m) continue;
    const key = normalizeKey(m[1]);
    if (!KEY_ALIASES[key] || data[key] !== undefined) continue;
    data[key] = parseScalar(m[2].replace(/\*+$/, ''));
  }
  return data;
}

export function kindFromFileName(file) {
  const name = basename(String(file)).toLowerCase();
  if (name.startsWith('trial-eval')) return 'trial-eval';
  if (name.startsWith('benchmark')) return 'benchmark';
  return 'unknown';
}

/**
 * benchmark.md / trial-eval.md を解釈する。
 * 先頭 YAML フロントマター＋最初の Markdown テーブルを抽出し、フロントマターが無い場合は
 * 本文の `key: value` 行からフォールバック抽出して警告を残す。
 * 戻り値: { benchmarks: [entry], warnings: [{ file, line, message }] }
 */
export function parseLegacyMd(text, { file = '<memory>', projectIdHint } = {}) {
  const warnings = [];
  const lines = splitLines(String(text ?? ''));
  const fm = extractFrontMatter(lines);
  const table = extractFirstTable(lines, fm.bodyStartLine);

  let meta = {};
  let frontMatter = null;
  let usedFallback = false;

  if (fm.data) {
    frontMatter = fm.data;
    meta = canonicalize(fm.data);
    for (const line of fm.skipped) {
      warnings.push({ file, line, message: 'フロントマターの行を key: value として解釈できないため無視しました' });
    }
  }
  if (!fm.data || Object.keys(meta).length === 0) {
    usedFallback = true;
    const reason = fm.unclosed
      ? 'フロントマターの終端 --- が見つかりません'
      : fm.data
        ? 'フロントマターに既知のキーがありません'
        : 'フロントマターがありません';
    const found = fallbackExtract(lines, table ? table.line - 1 : lines.length);
    meta = { ...canonicalize(found), ...meta };
    warnings.push({
      file,
      line: 1,
      message: `${reason}。本文からのフォールバック抽出を行いました（抽出キー: ${Object.keys(meta).join(', ') || 'なし'}）`,
    });
  }
  if (meta.project_id === undefined && projectIdHint) meta.project_id = projectIdHint;
  if (!table) {
    warnings.push({ file, line: 0, message: 'Markdown テーブルが見つかりません' });
  }

  const entry = {
    kind: kindFromFileName(file),
    file,
    run_id: meta.run_id ?? null,
    project_id: meta.project_id ?? null,
    base_sha: meta.base_sha ?? null,
    after_sha: meta.after_sha ?? null,
    n: meta.n ?? null,
    pass_before: meta.pass_before ?? null,
    pass_after: meta.pass_after ?? null,
    blind: meta.blind ?? null,
    model_version: meta.model_version ?? null,
    front_matter: frontMatter,
    fallback: usedFallback,
    table,
  };
  return { benchmarks: [entry], warnings };
}

export function parseLegacyMdFile(path, options = {}) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    return {
      benchmarks: [],
      warnings: [{ file: path, line: 0, message: `ファイルを読み込めません: ${err.code ?? err.message}` }],
    };
  }
  return parseLegacyMd(text, { ...options, file: path });
}
