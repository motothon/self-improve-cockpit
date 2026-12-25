import { readFileSync } from 'node:fs';
import { EVENT_TYPES, validateEvent } from '../schema.js';

export function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function splitLines(text) {
  return stripBom(text).split(/\r\n|\n|\r/);
}

/**
 * 1 Wave＝1 ファイルの JSONL テキストを構造化する。
 * 空行は無視し、壊れた JSON 行・必須キー欠損行は warnings に積んで読み飛ばす（例外は投げない）。
 * 戻り値: { records, warnings: [{ file, line, message }] }
 */
export function parseJsonl(text, { file = '<memory>' } = {}) {
  const records = [];
  const warnings = [];
  const lines = splitLines(String(text ?? ''));
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw.trim() === '') continue;
    const line = i + 1;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      warnings.push({ file, line, message: `JSON として解釈できません: ${err.message}` });
      continue;
    }
    const errors = validateEvent(obj);
    if (errors.length > 0) {
      warnings.push({ file, line, message: errors.join(' / ') });
      continue;
    }
    records.push({ ...obj, _source: { file, line } });
  }
  return { records, warnings };
}

export function parseJsonlFile(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    return {
      records: [],
      warnings: [{ file: path, line: 0, message: `ファイルを読み込めません: ${err.code ?? err.message}` }],
    };
  }
  return parseJsonl(text, { file: path });
}

export function groupByEventType(records) {
  const groups = Object.fromEntries(EVENT_TYPES.map((t) => [t, []]));
  for (const record of records) groups[record.event_type]?.push(record);
  return groups;
}
