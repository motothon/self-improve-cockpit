import { readFileSync } from 'node:fs';
import { BLAMES, CATEGORIES, OUTCOMES } from '../schema.js';
import { splitLines } from './jsonl.js';

export const LEGACY_FILL = 'legacy';

const HEADER_ALIASES = {
  ts: 'ts',
  date: 'ts',
  datetime: 'ts',
  timestamp: 'ts',
  日付: 'ts',
  日時: 'ts',
  project_id: 'project_id',
  project: 'project_id',
  repo: 'project_id',
  案件: 'project_id',
  wave_id: 'wave_id',
  wave: 'wave_id',
  run_id: 'wave_id',
  category: 'category',
  種別: 'category',
  domain_tag: 'domain_tag',
  domain: 'domain_tag',
  model_version: 'model_version',
  model: 'model_version',
  rubric_version: 'rubric_version',
  rubric: 'rubric_version',
  blame: 'blame',
  原因: 'blame',
  lesson_id: 'lesson_id',
  lesson: 'lesson_id',
  id: 'lesson_id',
  教訓: 'lesson_id',
  tag: 'tag',
  tags: 'tag',
  タグ: 'tag',
  outcome: 'outcome',
  result: 'outcome',
  結果: 'outcome',
  evidence_ref: 'evidence_ref',
  evidence: 'evidence_ref',
  ref: 'evidence_ref',
  根拠: 'evidence_ref',
  note: 'note',
  notes: 'note',
  memo: 'note',
  comment: 'note',
  メモ: 'note',
  備考: 'note',
  blame_reason: 'blame_reason',
};

const OUTCOME_ALIASES = {
  prevented: 'prevented',
  防止: 'prevented',
  防げた: 'prevented',
  false_positive: 'false_positive',
  fp: 'false_positive',
  誤検知: 'false_positive',
  missed: 'missed',
  miss: 'missed',
  見逃し: 'missed',
  漏れ: 'missed',
  rework: 'rework',
  手戻り: 'rework',
  やり直し: 'rework',
};

const BLAME_ALIASES = {
  agent: 'agent',
  pl_brief: 'pl_brief',
  pl: 'pl_brief',
  brief: 'pl_brief',
  env: 'env',
  environment: 'env',
  環境: 'env',
};

function normalizeKey(name) {
  return name.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function normalizeTs(value) {
  const v = value.trim();
  if (v === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * v0 の improvement-log.tsv を outcome イベント互換のレコードへ変換する。
 * ヘッダー名でマッピングし、欠損列は legacy 等で補完する。不正行は warnings に記録して継続する。
 * 戻り値: { records, warnings: [{ file, line, message }] }
 */
export function parseLegacyTsv(text, { file = '<memory>', projectIdHint = LEGACY_FILL } = {}) {
  const records = [];
  const warnings = [];
  const lines = splitLines(String(text ?? ''));

  let headerIndex = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() !== '') {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex === -1) return { records, warnings };

  const headerCells = lines[headerIndex].split('\t');
  const columns = headerCells.map((cell) => {
    const key = normalizeKey(cell);
    return { raw: cell.trim(), canonical: HEADER_ALIASES[key] ?? null };
  });
  if (!columns.some((c) => c.canonical)) {
    warnings.push({
      file,
      line: headerIndex + 1,
      message: 'ヘッダー行から既知の列名を認識できません。ファイル全体を読み飛ばします',
    });
    return { records, warnings };
  }

  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    const line = i + 1;
    const cells = raw.split('\t');
    if (cells.length < columns.length) {
      warnings.push({
        file,
        line,
        message: `列数が不足しています（ヘッダー ${columns.length} 列に対し ${cells.length} 列）。不足分は ${LEGACY_FILL} で補完します`,
      });
    } else if (cells.length > columns.length) {
      warnings.push({
        file,
        line,
        message: `列数が多すぎます（ヘッダー ${columns.length} 列に対し ${cells.length} 列）。超過分は無視します`,
      });
    }

    const mapped = {};
    const extra = {};
    columns.forEach((col, idx) => {
      const value = (cells[idx] ?? '').trim();
      if (col.canonical) {
        if (mapped[col.canonical] === undefined || mapped[col.canonical] === '') mapped[col.canonical] = value;
      } else if (col.raw !== '' && value !== '') {
        extra[col.raw] = value;
      }
    });

    const rowWarnings = [];
    const rawOutcome = mapped.outcome ?? '';
    const outcome = OUTCOME_ALIASES[normalizeKey(rawOutcome)] ?? (OUTCOMES.includes(rawOutcome) ? rawOutcome : null);
    if (!outcome) {
      warnings.push({
        file,
        line,
        message: rawOutcome === '' ? 'outcome（結果）列が空のため行を読み飛ばします' : `outcome を解釈できないため行を読み飛ばします: ${JSON.stringify(rawOutcome)}`,
      });
      continue;
    }

    let blame = 'agent';
    if (mapped.blame) {
      const b = BLAME_ALIASES[normalizeKey(mapped.blame)];
      if (b && BLAMES.includes(b)) blame = b;
      else rowWarnings.push(`blame を解釈できないため agent として扱います: ${JSON.stringify(mapped.blame)}`);
    }
    let category = 'work';
    if (mapped.category) {
      const c = normalizeKey(mapped.category);
      if (CATEGORIES.includes(c)) category = c;
      else rowWarnings.push(`category を解釈できないため work として扱います: ${JSON.stringify(mapped.category)}`);
    }
    let ts = null;
    if (mapped.ts) {
      ts = normalizeTs(mapped.ts);
      if (ts === null) rowWarnings.push(`日付を解釈できません: ${JSON.stringify(mapped.ts)}`);
    }
    for (const message of rowWarnings) warnings.push({ file, line, message });

    const record = {
      ts,
      project_id: mapped.project_id || projectIdHint,
      wave_id: mapped.wave_id || LEGACY_FILL,
      category,
      domain_tag: mapped.domain_tag || LEGACY_FILL,
      model_version: mapped.model_version || LEGACY_FILL,
      rubric_version: mapped.rubric_version || LEGACY_FILL,
      blame,
      event_type: 'outcome',
      lesson_id: mapped.lesson_id || `${LEGACY_FILL}-${line}`,
      tag: mapped.tag || LEGACY_FILL,
      outcome,
      evidence_ref: mapped.evidence_ref ?? '',
      note: mapped.note ?? '',
      legacy: true,
      _source: { file, line },
    };
    if (blame !== 'agent') record.blame_reason = mapped.blame_reason || `${LEGACY_FILL}: 根拠未記載`;
    if (Object.keys(extra).length > 0) record.extra = extra;
    records.push(record);
  }
  return { records, warnings };
}

export function parseLegacyTsvFile(path, options = {}) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    return {
      records: [],
      warnings: [{ file: path, line: 0, message: `ファイルを読み込めません: ${err.code ?? err.message}` }],
    };
  }
  return parseLegacyTsv(text, { ...options, file: path });
}
