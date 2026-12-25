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
import { createServer } from '../server.mjs';
import { DEMO_DATA_DIR } from '../src/parsers/workspace.js';
import { parseJsonlFile } from '../src/parsers/jsonl.js';
import { countChars } from '../src/parsers/workspace.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const tempDirs = [];
const servers = [];

function tempDir(prefix = 'sic3-server-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

after(async () => {
  for (const app of servers) {
    try {
      await app.close();
    } catch {
      // ignore
    }
  }
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

async function listenApp(options = {}) {
  const app = createServer(options);
  servers.push(app);
  const addr = await app.listen(0, '127.0.0.1');
  const port = typeof addr === 'object' && addr ? addr.port : addr;
  return { app, base: `http://127.0.0.1:${port}` };
}

async function jsonFetch(base, path, options = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { res, body };
}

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

describe('GET /api/health', () => {
  test('200 { ok: true, mode }', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const { res, body } = await jsonFetch(base, '/api/health');
    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(typeof body.mode, 'string');
  });
});

describe('GET /api/dashboard', () => {
  test('mode/scope/project 切替と不正クエリ 400', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    for (const mode of ['demo', 'live']) {
      for (const scope of ['all', 'work', 'bench']) {
        const { res, body } = await jsonFetch(base, `/api/dashboard?mode=${mode}&scope=${scope}`);
        assert.equal(res.status, 200, `${mode}/${scope}`);
        for (const key of [
          'summary',
          'verification_badges',
          'overkill',
          'blame_breakdown',
          'top_issues',
          'approval_queue',
          'last_improvement_scorecard',
          'roles',
          'history',
          'inventory',
          'warnings',
          'projects',
          'char_budget',
        ]) {
          assert.ok(key in body, key);
        }
      }
    }
    const one = await jsonFetch(base, '/api/dashboard?mode=demo&scope=all&project=demo-web-app');
    assert.equal(one.res.status, 200);
    assert.equal(one.body.project, 'demo-web-app');

    const badMode = await jsonFetch(base, '/api/dashboard?mode=nope');
    assert.equal(badMode.res.status, 400);
    assert.equal(badMode.body.error.code, 'bad_request');

    const badScope = await jsonFetch(base, '/api/dashboard?scope=nope');
    assert.equal(badScope.res.status, 400);
  });
});

describe('GET/PUT /api/config', () => {
  test('正常保存と不正値の 400（既存設定不変）', async () => {
    const dir = tempDir();
    const configPath = join(dir, 'config.json');
    const initial = {
      global_rules_path: 'rules.md',
      repo_paths: ['repo-a'],
      char_limit: 4000,
    };
    writeFileSync(configPath, `${JSON.stringify(initial, null, 2)}\n`);
    writeFileSync(join(dir, 'rules.md'), '- [R-001] a\n');
    mkdirSync(join(dir, 'repo-a', 'runs'), { recursive: true });

    const { base } = await listenApp({ rootDir: dir, configPath });
    const got = await jsonFetch(base, '/api/config');
    assert.equal(got.res.status, 200);
    assert.equal(got.body.char_limit, 4000);

    const ok = await jsonFetch(base, '/api/config', {
      method: 'PUT',
      body: JSON.stringify({
        global_rules_path: 'rules.md',
        repo_paths: ['repo-a'],
        char_limit: 3500,
      }),
    });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.body.char_limit, 3500);
    assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).char_limit, 3500);

    for (const bad of [
      { global_rules_path: 'rules.md', repo_paths: ['repo-a'], char_limit: 0 },
      { global_rules_path: 'rules.md', repo_paths: ['repo-a'], char_limit: -1 },
      { global_rules_path: 'rules.md', repo_paths: ['repo-a'], char_limit: '4000' },
    ]) {
      const res = await jsonFetch(base, '/api/config', {
        method: 'PUT',
        body: JSON.stringify(bad),
      });
      assert.equal(res.res.status, 400, JSON.stringify(bad));
      assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).char_limit, 3500);
    }

    const badJson = await fetch(`${base}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    assert.equal(badJson.status, 400);
    assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).char_limit, 3500);
  });
});

describe('proposals preview/apply', () => {
  test('存在しない提案は 404', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const { res, body } = await jsonFetch(base, '/api/proposals/no-such/preview', {
      method: 'POST',
      body: JSON.stringify({ mode: 'demo' }),
    });
    assert.equal(res.status, 404);
    assert.equal(body.error.code, 'not_found');
  });

  test('preview は diff と文字数ゲート情報を返す', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const { res, body } = await jsonFetch(base, '/api/proposals/prune%3AR-009/preview', {
      method: 'POST',
      body: JSON.stringify({ mode: 'demo' }),
    });
    assert.equal(res.status, 200);
    assert.equal(typeof body.diff, 'string');
    assert.equal(typeof body.current_chars, 'number');
    assert.equal(typeof body.projected_chars, 'number');
    assert.equal(typeof body.limit, 'number');
    assert.equal(typeof body.needs_one_in_one_out, 'boolean');
    assert.equal(typeof body.target_path, 'string');
  });

  test('mode=demo の apply は demo-data の hash/mtime を変えない', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const before = snapshotDir(DEMO_DATA_DIR);
    const { res, body } = await jsonFetch(base, '/api/proposals/prune%3AR-009/apply', {
      method: 'POST',
      body: JSON.stringify({ mode: 'demo' }),
    });
    assert.equal(res.status, 200);
    assert.equal(body.applied, true);
    assert.equal(body.dry_run, true);
    const after = snapshotDir(DEMO_DATA_DIR);
    for (const [path, snap] of before) {
      assert.equal(after.get(path).hash, snap.hash, path);
      assert.equal(after.get(path).mtimeMs, snap.mtimeMs, path);
    }
  });

  test('mode=live は一時ディレクトリで書き戻し＋ decision JSONL（warnings 0）', async () => {
    const dir = tempDir();
    cpSync(join(DEMO_DATA_DIR, 'global-rules.md'), join(dir, 'global-rules.md'));
    for (const name of ['demo-web-app', 'bench-parser', 'bench-docs-tool']) {
      cpSync(join(DEMO_DATA_DIR, 'repos', name), join(dir, 'repos', name), { recursive: true });
    }
    const configPath = join(dir, 'config.json');
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          global_rules_path: 'global-rules.md',
          repo_paths: [
            'repos/demo-web-app',
            'repos/bench-parser',
            'repos/bench-docs-tool',
          ],
          char_limit: 100000,
        },
        null,
        2,
      )}\n`,
    );

    const { base } = await listenApp({ rootDir: dir, configPath, publicDir: join(ROOT, 'public') });
    const before = readFileSync(join(dir, 'global-rules.md'), 'utf8');
    assert.equal(before.includes('[R-009]'), true);

    const { res, body } = await jsonFetch(base, '/api/proposals/prune%3AR-009/apply', {
      method: 'POST',
      body: JSON.stringify({ mode: 'live', note: 'prune ineffective naming rule' }),
    });
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.applied, true);
    assert.equal(body.dry_run, false);
    const after = readFileSync(join(dir, 'global-rules.md'), 'utf8');
    assert.equal(after.includes('[R-009]'), false);

    const runsDir = join(dir, 'repos', 'bench-docs-tool', 'runs');
    let found = null;
    let warnings = null;
    for (const name of readdirSync(runsDir).filter((n) => n.endsWith('.jsonl'))) {
      const parsed = parseJsonlFile(join(runsDir, name));
      const hit = parsed.records.find((r) => r.event_type === 'decision' && r.rule_id === 'R-009');
      if (hit) {
        found = hit;
        warnings = parsed.warnings;
      }
    }
    assert.ok(found, 'decision event not found');
    assert.equal(warnings.length, 0);
    assert.equal(found.action, 'prune');
  });

  test('許可外 target_path は 403・ファイル不変', async () => {
    const dir = tempDir();
    cpSync(join(DEMO_DATA_DIR, 'global-rules.md'), join(dir, 'global-rules.md'));
    mkdirSync(join(dir, 'repos', 'demo-web-app', 'runs'), { recursive: true });
    const outside = join(dir, 'outside.md');
    writeFileSync(outside, 'secret\n');
    const configPath = join(dir, 'config.json');
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          global_rules_path: 'global-rules.md',
          repo_paths: ['repos/demo-web-app'],
          char_limit: 100000,
        },
        null,
        2,
      )}\n`,
    );
    const { base } = await listenApp({ rootDir: dir, configPath, publicDir: join(ROOT, 'public') });
    const beforeHash = hashFile(outside);
    const { res, body } = await jsonFetch(base, '/api/proposals/prune%3AR-009/apply', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'live',
        target_path: outside,
      }),
    });
    assert.equal(res.status, 403);
    assert.equal(body.error.code, 'forbidden_path');
    assert.equal(hashFile(outside), beforeHash);
    assert.equal(readFileSync(join(dir, 'global-rules.md'), 'utf8').includes('[R-009]'), true);
  });

  test('許可ディレクトリ配下の外部向け symlink 経由の preview/apply は 403', async () => {
    const dir = tempDir();
    cpSync(join(DEMO_DATA_DIR, 'global-rules.md'), join(dir, 'global-rules.md'));
    for (const name of ['demo-web-app', 'bench-parser', 'bench-docs-tool']) {
      cpSync(join(DEMO_DATA_DIR, 'repos', name), join(dir, 'repos', name), { recursive: true });
    }
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    const victim = join(outside, 'victim.md');
    writeFileSync(victim, 'secret\n');
    const beforeHash = hashFile(victim);
    symlinkSync(outside, join(dir, 'link-out'));
    const nestedNew = join(dir, 'link-out', 'newdir', 'new-evil.md');

    const configPath = join(dir, 'config.json');
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          global_rules_path: 'global-rules.md',
          repo_paths: [
            'repos/demo-web-app',
            'repos/bench-parser',
            'repos/bench-docs-tool',
          ],
          char_limit: 100000,
        },
        null,
        2,
      )}\n`,
    );
    const { base } = await listenApp({ rootDir: dir, configPath, publicDir: join(ROOT, 'public') });

    for (const target_path of [join(dir, 'link-out', 'victim.md'), nestedNew]) {
      for (const action of ['preview', 'apply']) {
        const { res, body } = await jsonFetch(base, `/api/proposals/prune%3AR-009/${action}`, {
          method: 'POST',
          body: JSON.stringify({ mode: 'live', target_path }),
        });
        assert.equal(res.status, 403, `${action} ${target_path}`);
        assert.equal(body.error.code, 'forbidden_path');
      }
    }
    assert.equal(hashFile(victim), beforeHash);
    assert.equal(existsSync(nestedNew), false);
  });

  test('非オブジェクト JSON ボディと不正 URL エンコードは 400（500 にしない）', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    for (const payload of ['null', '[]', '123']) {
      const res = await fetch(`${base}/api/proposals/prune%3AR-009/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      assert.equal(res.status, 400, payload);
      const body = await res.json();
      assert.equal(body.error.code, 'bad_request');
    }

    const badProposal = await fetch(`${base}/api/proposals/%E0%A4%A/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(badProposal.status, 400);
    assert.equal((await badProposal.json()).error.code, 'bad_request');

    const badStatic = await fetch(`${base}/%E0%A4%A`);
    assert.ok(badStatic.status === 400 || badStatic.status === 403, `status=${badStatic.status}`);
  });

  test('文字数ゲート超過は one_in_one_out なしで 400', async () => {
    const dir = tempDir();
    // promote が必ず上限超過するよう、demo-data をコピーして char_limit を現状文字数に固定する
    cpSync(join(DEMO_DATA_DIR, 'global-rules.md'), join(dir, 'global-rules.md'));
    for (const name of ['demo-web-app', 'bench-parser', 'bench-docs-tool']) {
      cpSync(join(DEMO_DATA_DIR, 'repos', name), join(dir, 'repos', name), { recursive: true });
    }
    const current = countChars(readFileSync(join(dir, 'global-rules.md'), 'utf8'));
    const configPath = join(dir, 'config.json');
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          global_rules_path: 'global-rules.md',
          repo_paths: [
            'repos/demo-web-app',
            'repos/bench-parser',
            'repos/bench-docs-tool',
          ],
          char_limit: current,
        },
        null,
        2,
      )}\n`,
    );
    const beforeHash = hashFile(join(dir, 'global-rules.md'));
    const { base } = await listenApp({ rootDir: dir, configPath, publicDir: join(ROOT, 'public') });
    const { res, body } = await jsonFetch(base, '/api/proposals/promote%3AL-004/apply', {
      method: 'POST',
      body: JSON.stringify({ mode: 'live' }),
    });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(body.error.code, 'char_limit_exceeded');
    assert.equal(hashFile(join(dir, 'global-rules.md')), beforeHash);

    const ok = await jsonFetch(base, '/api/proposals/promote%3AL-004/apply', {
      method: 'POST',
      body: JSON.stringify({
        mode: 'live',
        one_in_one_out: { action: 'delete', rule_id: 'R-050' },
      }),
    });
    assert.equal(ok.res.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.applied, true);
  });
});

describe('静的ファイル配信のパストラバーサル', () => {
  test('/../package.json は 403 または 404', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const res = await fetch(`${base}/../package.json`);
    assert.ok(res.status === 403 || res.status === 404, `status=${res.status}`);
    const text = await res.text();
    assert.equal(text.includes('"name": "self-improve-cockpit"'), false);
  });

  test('/%2e%2e/package.json は 403 または 404', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const res = await fetch(`${base}/%2e%2e/package.json`);
    assert.ok(res.status === 403 || res.status === 404, `status=${res.status}`);
    const text = await res.text();
    assert.equal(text.includes('"name": "self-improve-cockpit"'), false);
  });

  test('public 配下の外部向け symlink は 403', async () => {
    const dir = tempDir();
    const pub = join(dir, 'public');
    mkdirSync(pub);
    writeFileSync(join(pub, 'index.html'), '<p>ok</p>\n');
    const secret = join(dir, 'secret.txt');
    writeFileSync(secret, 'top-secret\n');
    symlinkSync(secret, join(pub, 'leak.txt'));
    const { base } = await listenApp({
      rootDir: ROOT,
      publicDir: pub,
      config: {
        global_rules_path: join(DEMO_DATA_DIR, 'global-rules.md'),
        repo_paths: [join(DEMO_DATA_DIR, 'repos', 'demo-web-app')],
        char_limit: 4000,
      },
    });
    const res = await fetch(`${base}/leak.txt`);
    assert.equal(res.status, 403);
    const text = await res.text();
    assert.equal(text.includes('top-secret'), false);
  });

  test('正常な index.html は 200', async () => {
    const { base } = await listenApp({ rootDir: ROOT });
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /self-improve-cockpit/);
  });
});
