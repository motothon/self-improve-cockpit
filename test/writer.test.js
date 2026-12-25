import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { countChars, DEMO_DATA_DIR } from '../src/parsers/workspace.js';
import { parseJsonlFile } from '../src/parsers/jsonl.js';
import {
  WriterError,
  applyChange,
  applyOneInOneOut,
  assertAllowedWritePath,
  atomicWriteFile,
  buildProposalChange,
  evaluateCharGate,
  generateUnifiedDiff,
  isAllowedWritePath,
  mutateRulesText,
  previewChange,
  resolveSafeTarget,
} from '../src/writer.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tempDirs = [];

function tempDir(prefix = 'sic3-writer-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function hashFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function snapshotDir(root) {
  const out = new Map();
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else out.set(full, { hash: hashFile(full), mtimeMs: st.mtimeMs });
    }
  };
  walk(root);
  return out;
}

describe('generateUnifiedDiff', () => {
  test('変更行を -/+ で含む unified diff を返す', () => {
    const before = 'line1\nkeep\nline3\n';
    const after = 'line1\nchanged\nline3\n';
    const diff = generateUnifiedDiff(before, after, { path: 'rules.md' });
    assert.match(diff, /^--- a\/rules\.md$/m);
    assert.match(diff, /^\+\+\+ b\/rules\.md$/m);
    assert.match(diff, /^-keep$/m);
    assert.match(diff, /^\+changed$/m);
  });

  test('同一テキストなら空文字', () => {
    assert.equal(generateUnifiedDiff('a\n', 'a\n'), '');
  });
});

describe('evaluateCharGate 境界', () => {
  test('projected_chars === limit は許可（needs_one_in_one_out=false）', () => {
    // 末尾 LF 正規化後の文字数でゲートする
    const before = 'ab';
    const after = 'abc';
    const gate = evaluateCharGate({ beforeText: before, afterText: after, charLimit: 4 });
    assert.equal(gate.projected_chars, 4);
    assert.equal(gate.limit, 4);
    assert.equal(gate.needs_one_in_one_out, false);
  });

  test('projected_chars === limit + 1 は needs_one_in_one_out=true', () => {
    const gate = evaluateCharGate({ beforeText: 'a', afterText: 'abcd', charLimit: 4 });
    assert.equal(gate.projected_chars, 5);
    assert.equal(gate.needs_one_in_one_out, true);
  });
});

describe('mutateRulesText / one_in_one_out', () => {
  const sample = `# rules\n\n- [R-001] alpha rule text\n- [R-002] beta rule text that is somewhat long\n- [R-003] gamma\n`;

  test('delete でルール行を除去する', () => {
    const next = mutateRulesText(sample, { action: 'delete', rule_id: 'R-002' });
    assert.equal(next.includes('[R-002]'), false);
    assert.equal(next.includes('[R-001]'), true);
  });

  test('compress で本文を短縮する', () => {
    const next = mutateRulesText(sample, { action: 'compress', rule_id: 'R-002', text: 'short' });
    assert.match(next, /\[R-002\] short/);
  });

  test('relocate は delete と同様に除去する', () => {
    const next = applyOneInOneOut(sample, { action: 'relocate', rule_id: 'R-001' });
    assert.equal(next.includes('[R-001]'), false);
  });
});

describe('パス許可と原子的書き戻し', () => {
  test('許可ルート外と .. トラバーサルは拒否', () => {
    const dir = tempDir();
    const allowed = join(dir, 'allowed');
    mkdirSync(allowed);
    writeFileSync(join(allowed, 'rules.md'), 'ok\n');
    assert.equal(isAllowedWritePath(join(allowed, 'rules.md'), [allowed]), true);
    assert.equal(isAllowedWritePath(join(dir, 'outside.md'), [allowed]), false);
    assert.equal(isAllowedWritePath(join(allowed, '..', 'outside.md'), [allowed]), false);
    assert.throws(
      () => assertAllowedWritePath(join(dir, 'outside.md'), [join(allowed, 'rules.md')]),
      (err) => err instanceof WriterError && err.statusCode === 403,
    );
  });

  test('許可ディレクトリ配下の外部向け symlink 経由は既存・未作成多段とも拒否', () => {
    const dir = tempDir();
    const allowed = join(dir, 'allowed');
    const outside = join(dir, 'outside');
    mkdirSync(allowed);
    mkdirSync(outside);
    const victim = join(outside, 'victim.md');
    writeFileSync(victim, 'secret\n');
    const beforeHash = hashFile(victim);
    symlinkSync(outside, join(allowed, 'link-out'));

    const existingViaLink = join(allowed, 'link-out', 'victim.md');
    const nestedNew = join(allowed, 'link-out', 'newdir', 'new-evil.md');

    assert.ok(resolveSafeTarget(existingViaLink).startsWith(outside));
    assert.equal(isAllowedWritePath(existingViaLink, [allowed]), false);
    assert.equal(isAllowedWritePath(nestedNew, [allowed]), false);
    assert.throws(
      () => assertAllowedWritePath(existingViaLink, [allowed]),
      (err) => err instanceof WriterError && err.statusCode === 403,
    );
    assert.throws(
      () => assertAllowedWritePath(nestedNew, [allowed]),
      (err) => err instanceof WriterError && err.statusCode === 403,
    );

    assert.throws(
      () =>
        applyChange({
          change: {
            proposal: { id: 'prune:R-001', kind: 'prune', target_rule_id: 'R-001', projects: ['demo-web-app'] },
            target_path: existingViaLink,
            beforeText: 'secret\n',
            afterText: 'hacked\n',
            rule_id: 'R-001',
          },
          mode: 'live',
          charLimit: 1000,
          config: { global_rules_path: join(allowed, 'rules.md'), repo_paths: [allowed], char_limit: 1000 },
          target_path: existingViaLink,
        }),
      (err) => err instanceof WriterError && err.statusCode === 403,
    );
    assert.equal(hashFile(victim), beforeHash);
    assert.equal(existsSync(nestedNew), false);
  });

  test('atomicWriteFile は内容を置換し、失敗時用の一時ファイルを残さない', () => {
    const dir = tempDir();
    const file = join(dir, 'rules.md');
    writeFileSync(file, 'before\n');
    atomicWriteFile(file, 'after\n');
    assert.equal(readFileSync(file, 'utf8'), 'after\n');
    const leftovers = readdirSync(dir).filter((n) => n.includes('.tmp'));
    assert.deepEqual(leftovers, []);
  });
});

describe('applyChange 文字数ゲート', () => {
  test('limit+1 は one_in_one_out なしで 400・ファイル不変', () => {
    const dir = tempDir();
    const file = join(dir, 'rules.md');
    const before = '- [R-001] a\n';
    writeFileSync(file, before);
    const limit = countChars(before);
    const padded = 'x'.repeat(limit + 1);
    const change = {
      proposal: { id: 'promote:L-x', kind: 'promote', target_rule_id: 'R-999', projects: ['demo-web-app'] },
      target_path: file,
      beforeText: before,
      afterText: padded,
      rule_id: 'R-999',
    };
    assert.equal(countChars(padded), limit + 1);
    const beforeHash = hashFile(file);
    assert.throws(
      () =>
        applyChange({
          change,
          mode: 'live',
          charLimit: limit,
          config: { global_rules_path: file, repo_paths: [dir], char_limit: limit },
        }),
      (err) => err instanceof WriterError && err.statusCode === 400 && err.code === 'char_limit_exceeded',
    );
    assert.equal(hashFile(file), beforeHash);
  });

  test('projected === limit は live で許可', () => {
    const dir = tempDir();
    const repo = join(dir, 'demo-web-app');
    mkdirSync(join(repo, 'runs'), { recursive: true });
    const file = join(dir, 'rules.md');
    const before = 'abc';
    writeFileSync(file, before);
    const after = 'abe';
    // 正規化後 'abe\n' = 4
    const limit = 4;
    assert.equal(evaluateCharGate({ beforeText: before, afterText: after, charLimit: limit }).projected_chars, limit);
    const result = applyChange({
      change: {
        proposal: {
          id: 'prune:R-001',
          kind: 'prune',
          target_rule_id: 'R-001',
          projects: ['demo-web-app'],
        },
        target_path: file,
        beforeText: before,
        afterText: after,
        rule_id: 'R-001',
      },
      mode: 'live',
      charLimit: limit,
      config: { global_rules_path: file, repo_paths: [repo], char_limit: limit },
      now: () => new Date('2026-12-25T12:00:00.000Z'),
    });
    assert.equal(result.applied, true);
    assert.equal(result.dry_run, false);
    assert.equal(readFileSync(file, 'utf8'), 'abe\n');
  });

  test('delete / compress / relocate で limit 以下に収めれば 200 相当（例外なし）', () => {
    const dir = tempDir();
    const repo = join(dir, 'demo-web-app');
    mkdirSync(join(repo, 'runs'), { recursive: true });
    const file = join(dir, 'rules.md');
    const before = '- [R-001] short\n- [R-002] this is a long rule body to remove or compress\n';
    writeFileSync(file, before);
    const promoteAfter = `${before}- [R-900] brand new promoted rule text here\n`;
    const limit = countChars(before) + 5;
    assert.equal(evaluateCharGate({ beforeText: before, afterText: promoteAfter, charLimit: limit }).needs_one_in_one_out, true);

    for (const one_in_one_out of [
      { action: 'delete', rule_id: 'R-002' },
      { action: 'relocate', rule_id: 'R-002' },
      { action: 'compress', rule_id: 'R-002', text: 'x' },
    ]) {
      writeFileSync(file, before);
      const result = applyChange({
        change: {
          proposal: {
            id: 'promote:L-900',
            kind: 'promote',
            target_rule_id: 'R-900',
            projects: ['demo-web-app'],
          },
          target_path: file,
          beforeText: before,
          afterText: promoteAfter,
          rule_id: 'R-900',
        },
        mode: 'live',
        one_in_one_out,
        charLimit: limit,
        config: { global_rules_path: file, repo_paths: [repo], char_limit: limit },
        now: () => new Date('2026-12-25T12:00:00.000Z'),
      });
      assert.equal(result.applied, true);
      assert.equal(result.projected_chars <= limit, true, one_in_one_out.action);
    }
  });
});

describe('demo 不変 / live decision ログ', () => {
  test('mode=demo の apply は demo-data の hash/mtime を変えない', () => {
    const before = snapshotDir(DEMO_DATA_DIR);
    const change = buildProposalChange(
      {
        id: 'prune:R-009',
        kind: 'prune',
        target_rule_id: 'R-009',
        projects: ['bench-docs-tool'],
        expected_effect: 'demo dry-run',
      },
      { globalRulesPath: join(DEMO_DATA_DIR, 'global-rules.md') },
    );
    const result = applyChange({
      change,
      mode: 'demo',
      charLimit: 4000,
      config: {
        global_rules_path: join(DEMO_DATA_DIR, 'global-rules.md'),
        repo_paths: [
          join(DEMO_DATA_DIR, 'repos', 'demo-web-app'),
          join(DEMO_DATA_DIR, 'repos', 'bench-parser'),
          join(DEMO_DATA_DIR, 'repos', 'bench-docs-tool'),
        ],
        char_limit: 4000,
      },
    });
    assert.equal(result.applied, true);
    assert.equal(result.dry_run, true);
    const after = snapshotDir(DEMO_DATA_DIR);
    assert.equal(after.size, before.size);
    for (const [path, snap] of before) {
      assert.equal(after.get(path).hash, snap.hash, path);
      assert.equal(after.get(path).mtimeMs, snap.mtimeMs, path);
    }
  });

  test('mode=live は一時ツリーでルール更新と decision JSONL を追記し warnings 0', () => {
    const dir = tempDir();
    cpSync(join(DEMO_DATA_DIR, 'global-rules.md'), join(dir, 'global-rules.md'));
    const repo = join(dir, 'demo-web-app');
    mkdirSync(join(repo, 'runs'), { recursive: true });
    const file = join(dir, 'global-rules.md');
    const change = buildProposalChange(
      {
        id: 'prune:R-009',
        kind: 'prune',
        target_rule_id: 'R-009',
        projects: ['demo-web-app'],
        expected_effect: 'remove ineffective rule',
      },
      { globalRulesPath: file },
    );
    const beforeText = readFileSync(file, 'utf8');
    assert.equal(beforeText.includes('[R-009]'), true);
    const result = applyChange({
      change,
      mode: 'live',
      charLimit: 100000,
      config: { global_rules_path: file, repo_paths: [repo], char_limit: 100000 },
      now: () => new Date('2026-12-25T15:00:00.000Z'),
    });
    assert.equal(result.applied, true);
    assert.equal(result.dry_run, false);
    const afterText = readFileSync(file, 'utf8');
    assert.equal(afterText.includes('[R-009]'), false);

    const runFiles = readdirSync(join(repo, 'runs')).filter((n) => n.endsWith('.jsonl'));
    assert.equal(runFiles.length >= 1, true);
    const parsed = parseJsonlFile(join(repo, 'runs', runFiles[0]));
    assert.equal(parsed.warnings.length, 0);
    const decision = parsed.records.find((r) => r.event_type === 'decision');
    assert.ok(decision);
    assert.equal(decision.rule_id, 'R-009');
    assert.equal(decision.action, 'prune');
  });
});

describe('previewChange', () => {
  test('diff と文字数フィールドを返す', () => {
    const change = {
      proposal: { id: 'prune:R-001', kind: 'prune' },
      target_path: join(ROOT, 'rules.md'),
      beforeText: '- [R-001] a\n- [R-002] b\n',
      afterText: '- [R-002] b\n',
      rule_id: 'R-001',
    };
    const preview = previewChange(change, { charLimit: 100 });
    assert.equal(typeof preview.diff, 'string');
    assert.equal(typeof preview.current_chars, 'number');
    assert.equal(typeof preview.projected_chars, 'number');
    assert.equal(preview.limit, 100);
    assert.equal(typeof preview.needs_one_in_one_out, 'boolean');
    assert.equal(preview.target_path, change.target_path);
  });
});
