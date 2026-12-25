import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  RunLogError,
  appendEvents,
  parseCliArgs,
  prepareEvent,
  resolveRunPath,
  runLogCommand,
} from '../src/run-log.js';

const SCRIPT = fileURLToPath(new URL('../scripts/log-run.mjs', import.meta.url));
const FIXED_NOW = () => new Date('2026-10-05T12:34:56.000Z');

const BASE = {
  project_id: 'demo-web-app',
  wave_id: 'wave-01',
  category: 'work',
  domain_tag: 'web-ui',
  model_version: 'model-a-1.0',
  rubric_version: 'v1.0',
  blame: 'agent',
  event_type: 'outcome',
  lesson_id: 'L-1',
  tag: 't',
  outcome: 'missed',
  evidence_ref: 'e',
  note: 'n',
};

function cliArgsFromEvent(event, extra = []) {
  const args = [];
  for (const [key, value] of Object.entries(event)) {
    args.push(`--${key.replace(/_/g, '-')}`, String(value));
  }
  return [...args, ...extra];
}

function runCli(argv, { cwd, input } = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...argv], {
    cwd,
    input,
    encoding: 'utf8',
  });
}

describe('parseCliArgs / prepareEvent', () => {
  test('CLI 引数をフィールドへ変換し、ts を自動補完する', () => {
    const opts = parseCliArgs(cliArgsFromEvent(BASE));
    assert.equal(opts.fields.project_id, 'demo-web-app');
    assert.equal(opts.fields.event_type, 'outcome');
    const event = prepareEvent(opts.fields, { now: FIXED_NOW });
    assert.equal(event.ts, '2026-10-05T12:34:56.000Z');
  });

  test('必須項目欠損は RunLogError で拒否する', () => {
    const incomplete = { ...BASE };
    delete incomplete.category;
    assert.throws(() => prepareEvent(incomplete), (err) => {
      assert.ok(err instanceof RunLogError);
      assert.match(err.message, /category/);
      return true;
    });
  });

  test('不正な category / blame / event_type を拒否する', () => {
    for (const [key, value] of [
      ['category', 'other'],
      ['blame', 'someone'],
      ['event_type', 'unknown'],
    ]) {
      assert.throws(() => prepareEvent({ ...BASE, [key]: value }), RunLogError);
    }
  });

  test('project_id / wave_id のパストラバーサル文字を拒否する', () => {
    for (const value of ['../evil', 'a/b', 'a\\b', '..']) {
      assert.throws(() => prepareEvent({ ...BASE, project_id: value }), (err) => {
        assert.ok(err instanceof RunLogError);
        assert.match(err.message, /パストラバーサル|project_id/);
        return true;
      });
      assert.throws(() => prepareEvent({ ...BASE, wave_id: value }), RunLogError);
    }
  });

  test('resolveRunPath は YYYY-MM-DD_<project>_<wave>.jsonl を返す', () => {
    const event = prepareEvent(BASE, { now: FIXED_NOW });
    const path = resolveRunPath('/tmp/runs', event);
    assert.equal(path, join('/tmp/runs', '2026-10-05_demo-web-app_wave-01.jsonl'));
  });
});

describe('appendEvents / runLogCommand', () => {
  test('検証通過後にだけ 1 行追記し、末尾 LF を保つ', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-log-'));
    const event = prepareEvent(BASE, { now: FIXED_NOW });
    const [{ path, count }] = appendEvents(join(dir, 'runs'), [event]);
    assert.equal(count, 1);
    const body = readFileSync(path, 'utf8');
    assert.ok(body.endsWith('\n'));
    assert.equal(body.trimEnd().split('\n').length, 1);
    const parsed = JSON.parse(body.trimEnd());
    assert.equal(parsed.project_id, 'demo-web-app');
    assert.equal(parsed.ts, '2026-10-05T12:34:56.000Z');
  });

  test('既存ファイル末尾に改行が無くても、結合時に改行を挟んで追記する', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-log-nl-'));
    const runs = join(dir, 'runs');
    const event = prepareEvent(BASE, { now: FIXED_NOW });
    const path = resolveRunPath(runs, event);
    mkdirSync(runs, { recursive: true });
    writeFileSync(path, '{"existing":true}');
    appendEvents(runs, [event]);
    const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l !== '');
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]).existing, true);
    assert.equal(JSON.parse(lines[1]).project_id, 'demo-web-app');
  });

  test('dry-run はファイルを作らず検証だけ行う', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-log-dry-'));
    const result = runLogCommand(cliArgsFromEvent(BASE, ['--dry-run', '--runs-dir', join(dir, 'runs')]), {
      cwd: dir,
      now: FIXED_NOW,
    });
    assert.match(result.lines[0], /dry-run/);
    assert.equal(existsSync(join(dir, 'runs')), false);
  });

  test('--json と --stdin でイベントを受け取る', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-log-json-'));
    const jsonResult = runLogCommand(['--json', JSON.stringify(BASE), '--runs-dir', join(dir, 'runs')], {
      cwd: dir,
      now: FIXED_NOW,
    });
    assert.match(jsonResult.lines[0], /追記/);
    const stdinDir = mkdtempSync(join(tmpdir(), 'sic-log-stdin-'));
    const stdinResult = runLogCommand(['--stdin', '--runs-dir', join(stdinDir, 'runs')], {
      cwd: stdinDir,
      now: FIXED_NOW,
      readStdin: () => JSON.stringify({ ...BASE, wave_id: 'wave-02' }),
    });
    assert.match(stdinResult.lines[0], /追記/);
    assert.ok(existsSync(join(stdinDir, 'runs', '2026-10-05_demo-web-app_wave-02.jsonl')));
  });
});

describe('scripts/log-run.mjs（プロセス境界）', () => {
  test('正常追記は exit 0、ファイルに 1 行を書く', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cli-ok-'));
    const result = runCli(cliArgsFromEvent(BASE, ['--ts', '2026-10-05T12:00:00.000Z']), { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    const files = readdirSync(join(dir, 'runs'));
    assert.deepEqual(files, ['2026-10-05_demo-web-app_wave-01.jsonl']);
    const line = readFileSync(join(dir, 'runs', files[0]), 'utf8').trimEnd();
    assert.equal(JSON.parse(line).lesson_id, 'L-1');
  });

  test('project_id に ../evil を渡すと非0で拒否し、ファイルを汚さない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cli-evil-'));
    const result = runCli(
      cliArgsFromEvent({ ...BASE, project_id: '../evil' }, ['--ts', '2026-10-05T12:00:00.000Z']),
      { cwd: dir },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /パストラバーサル|\.\.\/evil|project_id/);
    assert.equal(existsSync(join(dir, 'runs')), false);
  });

  test('必須欠損・不正な category は非0で拒否し、ファイルを汚さない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cli-bad-'));
    const missing = runCli(
      ['--project-id', 'demo', '--wave-id', 'w1', '--event-type', 'outcome'],
      { cwd: dir },
    );
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /必須|category|domain_tag|blame/);
    assert.equal(existsSync(join(dir, 'runs')), false);

    const badCat = runCli(cliArgsFromEvent({ ...BASE, category: 'other' }), { cwd: dir });
    assert.notEqual(badCat.status, 0);
    assert.match(badCat.stderr, /category/);
    assert.equal(existsSync(join(dir, 'runs')), false);
  });

  test('標準入力からの追記も exit 0', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-cli-stdin-'));
    const result = runCli(['--stdin', '--ts', '2026-10-05T12:00:00.000Z'], {
      cwd: dir,
      input: JSON.stringify(BASE),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(dir, 'runs', '2026-10-05_demo-web-app_wave-01.jsonl')));
  });
});
