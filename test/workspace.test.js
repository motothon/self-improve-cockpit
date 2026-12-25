import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  countChars,
  DEMO_DATA_DIR,
  demoWorkspaceConfig,
  loadDemoWorkspace,
  loadWorkspace,
} from '../src/parsers/workspace.js';

describe('countChars', () => {
  test('BOM を除き、改行を LF に正規化した Unicode コードポイント数を返す', () => {
    assert.equal(countChars('abc'), 3);
    assert.equal(countChars('\uFEFFabc'), 3);
    assert.equal(countChars('a\r\nb'), 3);
    assert.equal(countChars('a\rb'), 3);
    assert.equal(countChars('あいう'), 3);
    assert.equal(countChars(''), 0);
  });
});

describe('loadWorkspace', () => {
  test('存在しないディレクトリ指定は例外にせず warnings に積む', () => {
    const missingGlobal = join(tmpdir(), 'sic-no-such-global-rules-xyz');
    const missingRepo = join(tmpdir(), 'sic-no-such-repo-xyz');
    const { records, rules, benchmarks, warnings } = loadWorkspace({
      globalRulesPath: missingGlobal,
      repoPaths: [missingRepo],
    });
    assert.equal(records.length, 0);
    assert.equal(rules.length, 0);
    assert.equal(benchmarks.length, 0);
    assert.ok(warnings.some((w) => w.file === missingGlobal && /存在しません/.test(w.message)));
    assert.ok(warnings.some((w) => w.file === missingRepo && /存在しません/.test(w.message)));
  });

  test('空のリポジトリディレクトリは警告のみで落ちない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sic-empty-repo-'));
    const { records, rules, benchmarks, warnings } = loadWorkspace({ repoPaths: [dir] });
    assert.equal(records.length, 0);
    assert.equal(rules.length, 0);
    assert.equal(benchmarks.length, 0);
    assert.ok(warnings.some((w) => w.file === dir && /見つかりません/.test(w.message)));
  });

  test('JSONL・v0 TSV/MD・ルールを横断読み込みし、文字数実測つきで返す', () => {
    const root = mkdtempSync(join(tmpdir(), 'sic-ws-'));
    const globalPath = join(root, 'global.md');
    writeFileSync(globalPath, '# G\n\n- [G-1] グローバルルールの一行\n');

    const repo = join(root, 'sample-app');
    mkdirSync(join(repo, 'runs'), { recursive: true });
    writeFileSync(join(repo, 'AGENTS.md'), '# R\n\n- [R-1] リポジトリルール\n');
    writeFileSync(
      join(repo, 'runs', '2026-10-05_sample-app_wave-01.jsonl'),
      `${JSON.stringify({
        ts: '2026-10-05T10:00:00.000Z',
        project_id: 'sample-app',
        wave_id: 'wave-01',
        category: 'work',
        domain_tag: 'web',
        model_version: 'm',
        rubric_version: 'v1.0',
        blame: 'agent',
        event_type: 'outcome',
        lesson_id: 'L-1',
        tag: 't',
        outcome: 'missed',
        evidence_ref: 'e',
        note: 'n',
      })}\n`,
    );
    writeFileSync(
      join(repo, 'improvement-log.tsv'),
      'date\tlesson\ttag\toutcome\n2026-09-01\tL-legacy\tt\tprevented\n',
    );
    writeFileSync(
      join(repo, 'benchmark.md'),
      '---\nrun_id: r-1\nproject_id: sample-app\nn: 3\npass_before: 1\npass_after: 2\n---\n\n| a |\n|---|\n| 1 |\n',
    );

    const result = loadWorkspace({ globalRulesPath: globalPath, repoPaths: [repo] });
    assert.equal(result.records.length, 2);
    assert.ok(result.records.some((r) => r.event_type === 'outcome' && r.lesson_id === 'L-1'));
    assert.ok(result.records.some((r) => r.legacy === true && r.lesson_id === 'L-legacy'));
    assert.equal(result.benchmarks.length, 1);
    assert.equal(result.benchmarks[0].run_id, 'r-1');
    assert.equal(result.rules.length, 2);
    const global = result.rules.find((r) => r.scope === 'global');
    const local = result.rules.find((r) => r.scope === 'repo');
    assert.ok(global);
    assert.ok(local);
    assert.equal(global.chars, countChars(readFileSync(globalPath, 'utf8')));
    assert.equal(global.items.length, 1);
    assert.equal(global.items[0].id, 'G-1');
    assert.equal(local.items[0].id, 'R-1');
    assert.deepEqual(result.warnings, []);
  });

  test('壊れた JSONL 行があっても横断読込を継続し warnings に積む', () => {
    const root = mkdtempSync(join(tmpdir(), 'sic-ws-broken-'));
    mkdirSync(join(root, 'runs'), { recursive: true });
    writeFileSync(
      join(root, 'runs', '2026-10-05_sample_wave-01.jsonl'),
      'not-json\n{"ts":"2026-10-05T10:00:00.000Z","project_id":"sample","wave_id":"wave-01","category":"work","domain_tag":"d","model_version":"m","rubric_version":"v1.0","blame":"agent","event_type":"outcome","lesson_id":"L-1","tag":"t","outcome":"missed"}\n',
    );
    const { records, warnings } = loadWorkspace({ repoPaths: [root] });
    assert.equal(records.length, 1);
    assert.ok(warnings.some((w) => /JSON/.test(w.message)));
  });

  test('同じ repoPaths を重複指定しても二重読み込みしない', () => {
    const root = mkdtempSync(join(tmpdir(), 'sic-ws-dup-'));
    mkdirSync(join(root, 'runs'), { recursive: true });
    writeFileSync(
      join(root, 'runs', '2026-10-05_sample_wave-01.jsonl'),
      '{"ts":"2026-10-05T10:00:00.000Z","project_id":"sample","wave_id":"wave-01","category":"work","domain_tag":"d","model_version":"m","rubric_version":"v1.0","blame":"agent","event_type":"outcome","lesson_id":"L-1","tag":"t","outcome":"missed"}\n',
    );
    const { records } = loadWorkspace({ repoPaths: [root, root] });
    assert.equal(records.length, 1);
  });

  test('demoWorkspaceConfig / loadDemoWorkspace がデモデータを読み込む', () => {
    const cfg = demoWorkspaceConfig();
    assert.ok(cfg.globalRulesPath.startsWith(DEMO_DATA_DIR));
    assert.equal(cfg.repoPaths.length, 3);
    const ws = loadDemoWorkspace();
    assert.ok(ws.records.length >= 60);
    assert.ok(ws.rules.length >= 4);
    assert.ok(ws.benchmarks.length >= 4);
  });
});
