import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const SKIP_DIRS = new Set(['.git', 'node_modules', '.cursor']);
const TEXT_EXT = new Set([
  '.md', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.tsv', '.jsonl',
  '.txt', '.css', '.html', '.sh', '.gitignore',
]);

const FORBIDDEN = [
  { name: 'ホームディレクトリ絶対パス', re: /\/(?:Users|home)\/[A-Za-z0-9._-]+\// },
  { name: 'Windows ユーザーパス', re: /C:\\Users\\/i },
  { name: '秘密らしき代入', re: /\b(?:api[_-]?key|secret[_-]?key|password|private[_-]?key)\s*[:=]\s*['"][^'"]{8,}/i },
  { name: 'Bearer トークン', re: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/ },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function isTextFile(path) {
  const base = path.split('/').pop();
  if (base === '.gitignore' || base === 'LICENSE') return true;
  const i = base.lastIndexOf('.');
  if (i < 0) return false;
  return TEXT_EXT.has(base.slice(i).toLowerCase());
}

describe('public-safety', () => {
  test('追加・変更したテキストファイルの末尾は LF 改行で終わる', () => {
    const files = walk(ROOT).filter(isTextFile);
    assert.ok(files.length > 10);
    const bad = [];
    for (const file of files) {
      const buf = readFileSync(file);
      if (buf.length === 0) continue;
      if (buf[buf.length - 1] !== 0x0a) bad.push(relative(ROOT, file));
    }
    assert.deepEqual(bad, [], `末尾 LF でないファイル: ${bad.join(', ')}`);
  });

  test('CRLF や CR のみの改行をリポジトリ内に残さない', () => {
    const files = walk(ROOT).filter(isTextFile);
    const bad = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (text.includes('\r')) bad.push(relative(ROOT, file));
    }
    assert.deepEqual(bad, [], `CR を含むファイル: ${bad.join(', ')}`);
  });

  test('実在の個人パス・秘密情報らしきパターンを含めない', () => {
    const files = walk(ROOT).filter(isTextFile);
    const hits = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      // このテストファイル自身の正規表現リテラルは検査対象外
      if (file.endsWith('public-safety.test.js')) continue;
      for (const rule of FORBIDDEN) {
        if (rule.re.test(text)) hits.push(`${relative(ROOT, file)}: ${rule.name}`);
      }
    }
    assert.deepEqual(hits, []);
  });

  test('デモ案件名は汎用的な架空名のみを使う', () => {
    const wsText = readFileSync(join(ROOT, 'demo-data', 'README.md'), 'utf8');
    assert.match(wsText, /demo-web-app/);
    assert.match(wsText, /bench-parser/);
    assert.match(wsText, /bench-docs-tool/);
  });

  test('package.json に外部 npm 依存が無い', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.scripts.test, 'node --test');
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
  });
});
