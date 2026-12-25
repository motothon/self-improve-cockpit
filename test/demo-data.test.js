import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { DEMO_DATA_DIR, countChars, loadDemoWorkspace } from '../src/parsers/workspace.js';

describe('demo-data', () => {
  test('3プロジェクト（work / bench / bench）を横断読込できる', () => {
    const ws = loadDemoWorkspace();
    const projects = new Set(ws.records.map((r) => r.project_id));
    assert.ok(projects.has('demo-web-app'));
    assert.ok(projects.has('bench-parser'));
    assert.ok(projects.has('bench-docs-tool'));
    assert.ok(ws.records.some((r) => r.project_id === 'demo-web-app' && r.category === 'work'));
    assert.ok(ws.records.some((r) => r.project_id === 'bench-parser' && r.category === 'bench'));
    assert.ok(ws.records.some((r) => r.project_id === 'bench-docs-tool' && r.category === 'bench'));
  });

  test('6種の event_type と 3役の role_metrics を含む', () => {
    const ws = loadDemoWorkspace();
    const types = new Set(ws.records.map((r) => r.event_type));
    for (const t of ['outcome', 'role_metrics', 'ablation', 'mini_bench', 'decision', 'verification']) {
      assert.ok(types.has(t), t);
    }
    const roles = new Set(
      ws.records.filter((r) => r.event_type === 'role_metrics').map((r) => r.role),
    );
    assert.deepEqual([...roles].sort(), ['implementer', 'reviewer', 'verifier']);
  });

  test('blame=pl_brief / env の除外例と、ablation の +33/+18/+0 を含む', () => {
    const ws = loadDemoWorkspace();
    assert.ok(ws.records.some((r) => r.blame === 'pl_brief'));
    assert.ok(ws.records.some((r) => r.blame === 'env'));
    const lifts = ws.records
      .filter((r) => r.event_type === 'ablation')
      .map((r) => r.with_rule_score - r.base_score)
      .sort((a, b) => b - a);
    assert.deepEqual(lifts, [33, 18, 0]);
  });

  test('mini_bench 推移・verification・ルールファイル・v0 互換サンプルを含む', () => {
    const ws = loadDemoWorkspace();
    const mini = ws.records.filter((r) => r.event_type === 'mini_bench');
    assert.ok(mini.length >= 3);
    assert.ok(mini.some((r) => r.model_updated === true));
    assert.ok(ws.records.some((r) => r.event_type === 'verification'));

    assert.ok(ws.rules.some((r) => r.scope === 'global' && r.chars > 3000));
    assert.ok(ws.rules.some((r) => r.scope === 'repo' && /demo-web-app/.test(r.path)));
    assert.ok(ws.rules.some((r) => r.scope === 'repo' && /bench-parser/.test(r.path)));
    assert.ok(ws.rules.some((r) => r.scope === 'repo' && /bench-docs-tool/.test(r.path)));

    assert.ok(ws.records.some((r) => r.legacy === true));
    assert.ok(ws.benchmarks.some((b) => b.kind === 'benchmark' && b.fallback === false));
    assert.ok(ws.benchmarks.some((b) => b.kind === 'trial-eval' && b.fallback === true));
  });

  test('グローバルルールの文字数実測がファイル内容と一致する', () => {
    const path = join(DEMO_DATA_DIR, 'global-rules.md');
    assert.ok(existsSync(path));
    const expected = countChars(readFileSync(path, 'utf8'));
    const ws = loadDemoWorkspace();
    const global = ws.rules.find((r) => r.scope === 'global');
    assert.equal(global.chars, expected);
    assert.ok(global.items.length >= 50);
  });

  test('虚偽完了（false_completion）と 2案件以上で再発する教訓を含む', () => {
    const ws = loadDemoWorkspace();
    assert.ok(ws.records.some((r) => r.event_type === 'role_metrics' && r.false_completion === true));
    const byLesson = new Map();
    for (const r of ws.records) {
      if (r.event_type !== 'outcome') continue;
      if (r.outcome !== 'missed' && r.outcome !== 'rework') continue;
      if (!byLesson.has(r.lesson_id)) byLesson.set(r.lesson_id, new Set());
      byLesson.get(r.lesson_id).add(r.project_id);
    }
    assert.ok([...byLesson.values()].some((projects) => projects.size >= 2));
  });
});
