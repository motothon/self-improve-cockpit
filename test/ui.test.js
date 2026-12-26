import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import { createServer } from '../server.mjs';
import {
  autoTestTone,
  charBudgetPercent,
  classifyDiffLine,
  collectOneInOneOutRuleIds,
  escapeHtml,
  errorMessageFromBody,
  flattenApprovalQueue,
  formatLiftPt,
  liftBarPercent,
  liveCheckTone,
  modelUpdateMarkerXs,
  normalizeProjectList,
  overallScoreFromTotals,
  resetProjectFilterOnModeChange,
  resolveSelectedProjectId,
  seriesToSvgCoords,
  severityForScore,
  shortWarningFile,
  shouldReplaceAllProjects,
  updateAllProjects,
} from '../public/view-helpers.js';

async function listenEphemeral(app) {
  // 空きポートを OS に選ばせる
  return app.listen(0, '127.0.0.1');
}

describe('view-helpers: severityForScore 境界値', () => {
  test('14 は danger、15/18 は warning、19 は ok', () => {
    assert.equal(severityForScore(14), 'danger');
    assert.equal(severityForScore(15), 'warning');
    assert.equal(severityForScore(18), 'warning');
    assert.equal(severityForScore(19), 'ok');
    assert.equal(severityForScore(25), 'ok');
    assert.equal(severityForScore(0), 'danger');
  });

  test('非数・範囲外はクランプして判定する', () => {
    assert.equal(severityForScore(-3), 'danger');
    assert.equal(severityForScore(100), 'ok');
    assert.equal(severityForScore(null), 'danger');
    assert.equal(severityForScore(undefined), 'danger');
  });
});

describe('view-helpers: XSS エスケープ', () => {
  test('HTML 特殊文字とスクリプト片をエスケープする', () => {
    const dirty = `<img src=x onerror="alert('xss')"> & "quotes"`;
    const escaped = escapeHtml(dirty);
    assert.equal(escaped.includes('<'), false);
    assert.equal(escaped.includes('>'), false);
    assert.match(escaped, /&lt;img/);
    assert.match(escaped, /&amp;/);
    assert.match(escaped, /&quot;quotes&quot;/);
    assert.match(escaped, /&#39;xss&#39;/);
  });

  test('null / undefined は空文字', () => {
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
  });
});

describe('view-helpers: 空データと座標計算', () => {
  test('空の series は空の points / coords', () => {
    const result = seriesToSvgCoords([], 'work_pass_rate');
    assert.equal(result.points, '');
    assert.deepEqual(result.coords, []);
  });

  test('単一点と複数点の座標が幅・高さ内に収まる', () => {
    const width = 200;
    const height = 100;
    const padding = 10;
    const one = seriesToSvgCoords([{ work_pass_rate: 50 }], 'work_pass_rate', {
      width,
      height,
      padding,
    });
    assert.equal(one.coords.length, 1);
    assert.ok(one.coords[0].x >= padding && one.coords[0].x <= width - padding);
    assert.ok(one.coords[0].y >= padding && one.coords[0].y <= height - padding);

    const many = seriesToSvgCoords(
      [
        { work_pass_rate: 0 },
        { work_pass_rate: 100 },
        { work_pass_rate: 50 },
      ],
      'work_pass_rate',
      { width, height, padding },
    );
    assert.equal(many.coords.length, 3);
    assert.equal(many.coords[0].y, height - padding);
    assert.equal(many.coords[1].y, padding);
    assert.match(many.points, /,/);
  });

  test('model_updated マーカーの X を返す', () => {
    const series = [
      { model_updated: false },
      { model_updated: true },
      { model_updated: false },
    ];
    const markers = modelUpdateMarkerXs(series, { width: 200, padding: 0 });
    assert.equal(markers.length, 1);
    assert.equal(markers[0].index, 1);
    assert.equal(markers[0].x, 100);
  });

  test('flattenApprovalQueue は空オブジェクトでも空配列', () => {
    assert.deepEqual(flattenApprovalQueue(null), []);
    assert.deepEqual(flattenApprovalQueue({}), []);
    assert.deepEqual(
      flattenApprovalQueue({
        promote: [{ id: 'a', kind: 'promote' }],
        prune: [{ id: 'b', kind: 'prune' }],
        tier1_graduate: [{ id: 'c', kind: 'tier1_graduate' }],
      }).map((x) => x.id),
      ['a', 'b', 'c'],
    );
  });
});

describe('view-helpers: format / classify / budget', () => {
  test('formatLiftPt', () => {
    assert.equal(formatLiftPt(3), '+3pt');
    assert.equal(formatLiftPt(0), '+0pt');
    assert.equal(formatLiftPt(-2), '-2pt');
    assert.equal(formatLiftPt(null), '');
    assert.equal(formatLiftPt(undefined), '');
  });

  test('classifyDiffLine', () => {
    assert.equal(classifyDiffLine('--- a/file'), 'file');
    assert.equal(classifyDiffLine('+++ b/file'), 'file');
    assert.equal(classifyDiffLine('@@ -1,2 +1,2 @@'), 'hunk');
    assert.equal(classifyDiffLine('+added'), 'add');
    assert.equal(classifyDiffLine('-removed'), 'del');
    assert.equal(classifyDiffLine(' context'), 'ctx');
    assert.equal(classifyDiffLine(''), 'empty');
  });

  test('charBudgetPercent は 0..100 にクランプ', () => {
    assert.equal(charBudgetPercent(0, 4000), 0);
    assert.equal(charBudgetPercent(2000, 4000), 50);
    assert.equal(charBudgetPercent(5000, 4000), 100);
    assert.equal(charBudgetPercent(-10, 4000), 0);
  });

  test('overallScoreFromTotals / badge tones / error message', () => {
    assert.equal(overallScoreFromTotals({ implementer: 30, reviewer: 40, verifier: 50 }), 40);
    assert.equal(overallScoreFromTotals(null), null);
    assert.equal(autoTestTone('PASS'), 'pass');
    assert.equal(autoTestTone('FAIL'), 'fail');
    assert.equal(autoTestTone('SKIP'), 'skip');
    assert.equal(liveCheckTone('UI済'), 'ui');
    assert.equal(liveCheckTone('API済'), 'api');
    assert.equal(liveCheckTone('未確認'), 'none');
    assert.equal(
      errorMessageFromBody({ error: { code: 'bad_request', message: '不正です' } }),
      '不正です',
    );
    assert.equal(errorMessageFromBody(null, 'fallback'), 'fallback');
    assert.equal(shortWarningFile('/tmp/demo/repos/demo-web-app/improvement-log.tsv'), 'demo-web-app/improvement-log.tsv');
  });
});

describe('view-helpers: 個別案件候補リスト保持', () => {
  const allThree = [
    { id: 'bench-docs-tool', record_count: 1 },
    { id: 'bench-parser', record_count: 1 },
    { id: 'demo-web-app', record_count: 1 },
  ];

  test('scope=all かつ project 未指定の応答だけで全候補を更新する', () => {
    assert.equal(shouldReplaceAllProjects({ scope: 'all', project: null }), true);
    assert.equal(shouldReplaceAllProjects({ scope: 'all', project: '' }), true);
    assert.equal(shouldReplaceAllProjects({ scope: 'all', project: 'demo-web-app' }), false);
    assert.equal(shouldReplaceAllProjects({ scope: 'work', project: null }), false);
    assert.equal(shouldReplaceAllProjects({ scope: 'bench', project: null }), false);

    const fromAll = updateAllProjects([], allThree, { scope: 'all', project: null });
    assert.deepEqual(
      fromAll.map((p) => p.id),
      ['bench-docs-tool', 'bench-parser', 'demo-web-app'],
    );
  });

  test('project 指定応答では他候補が消えない', () => {
    const prev = normalizeProjectList(allThree);
    const filtered = updateAllProjects(prev, [{ id: 'demo-web-app' }], {
      scope: 'all',
      project: 'demo-web-app',
    });
    assert.deepEqual(
      filtered.map((p) => p.id),
      ['bench-docs-tool', 'bench-parser', 'demo-web-app'],
    );
    assert.equal(resolveSelectedProjectId(filtered, 'demo-web-app'), 'demo-web-app');
    assert.equal(resolveSelectedProjectId(filtered, 'missing'), 'bench-docs-tool');
  });

  test('scope=work / bench 応答でも他候補が消えない', () => {
    const prev = normalizeProjectList(allThree);
    const afterWork = updateAllProjects(prev, [{ id: 'demo-web-app' }], {
      scope: 'work',
      project: null,
    });
    assert.deepEqual(
      afterWork.map((p) => p.id),
      ['bench-docs-tool', 'bench-parser', 'demo-web-app'],
    );
    const afterBench = updateAllProjects(afterWork, [{ id: 'bench-parser' }], {
      scope: 'bench',
      project: null,
    });
    assert.deepEqual(
      afterBench.map((p) => p.id),
      ['bench-docs-tool', 'bench-parser', 'demo-web-app'],
    );
  });

  test('モード切替時は候補と選択と scopeUi をリセットする', () => {
    const reset = resetProjectFilterOnModeChange();
    assert.deepEqual(reset.allProjects, []);
    assert.equal(reset.selectedProject, null);
    assert.equal(reset.scopeUi, 'all');
  });

  test('liftBarPercent は負数・NaN を 0..100 にクランプする', () => {
    assert.equal(liftBarPercent(50, 100), 50);
    assert.equal(liftBarPercent(-10, 100), 0);
    assert.equal(liftBarPercent(200, 100), 100);
    assert.equal(liftBarPercent(Number.NaN, 100), 0);
    assert.equal(liftBarPercent(10, 0), 100);
  });

  test('collectOneInOneOutRuleIds は global を優先し 0 件ならフォールバック', () => {
    const data = {
      inventory: {
        placements: {
          プロンプト必須: [
            { rule_id: 'R-global', scope: 'global' },
            { rule_id: 'R-repo', scope: 'repo' },
          ],
          仕組み化へ: [],
          素で合格: [{ rule_id: 'R-base', scope: 'global' }],
        },
      },
    };
    assert.deepEqual(collectOneInOneOutRuleIds(data, 'R-global'), ['R-base']);
    const onlyRepo = {
      inventory: {
        placements: {
          プロンプト必須: [{ rule_id: 'R-repo', scope: 'repo' }],
          仕組み化へ: [],
          素で合格: [],
        },
      },
    };
    assert.deepEqual(collectOneInOneOutRuleIds(onlyRepo, null), ['R-repo']);
  });
});

describe('静的配信: index.html / styles.css / app.js', () => {
  test('HTTP 経由で 200 を返し、主要要素と ESM モジュールが存在する', async () => {
    const app = createServer();
    const addr = await listenEphemeral(app);
    const port = addr.port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const indexRes = await fetch(`${base}/`);
      assert.equal(indexRes.status, 200);
      const indexHtml = await indexRes.text();
      assert.match(indexHtml, /self-improve-cockpit/);
      assert.match(indexHtml, /id="mode-select"/);
      assert.match(indexHtml, /id="scope-select"/);
      assert.match(indexHtml, /id="config-dialog"/);
      assert.match(indexHtml, /formnovalidate/);
      assert.match(indexHtml, /data-tab="field"/);
      assert.match(indexHtml, /data-tab="roles"/);
      assert.match(indexHtml, /data-tab="history"/);
      assert.match(indexHtml, /data-tab="comparison"/);
      assert.match(indexHtml, /id="tab-btn-comparison"/);
      assert.match(indexHtml, /id="panel-comparison"/);
      assert.match(indexHtml, /data-tab="inventory"/);
      assert.match(indexHtml, /src="\/app\.js"/);
      assert.match(indexHtml, /href="\/styles\.css"/);

      const cssRes = await fetch(`${base}/styles.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);
      const css = await cssRes.text();
      assert.match(css, /--accent/);

      const jsRes = await fetch(`${base}/app.js`);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') ?? '', /javascript/);
      const js = await jsRes.text();
      assert.match(js, /fetchDashboard/);
      assert.match(js, /view-helpers\.js/);

      const helpersRes = await fetch(`${base}/view-helpers.js`);
      assert.equal(helpersRes.status, 200);
      const helpers = await helpersRes.text();
      assert.match(helpers, /export function severityForScore/);
      assert.match(helpers, /export function escapeHtml/);
      assert.match(helpers, /export function updateAllProjects/);
      assert.match(helpers, /export function resolveSelectedProjectId/);

      const apiRes = await fetch(`${base}/api.js`);
      assert.equal(apiRes.status, 200);

      const dash = await fetch(`${base}/api/dashboard?mode=demo&scope=all`);
      assert.equal(dash.status, 200);
      const body = await dash.json();
      assert.ok(body.summary);
      assert.ok(body.verification_badges);
      assert.ok(body.approval_queue);
      assert.ok(body.roles);
      assert.ok(body.history);
      assert.ok(body.inventory);
      assert.ok(Array.isArray(body.warnings));
    } finally {
      await app.close();
    }
  });
});
