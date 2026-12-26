import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import { createServer } from '../server.mjs';
import { escapeHtml } from '../public/view-helpers.js';
import {
  UNMEASURED_LABEL,
  baselineBadgeText,
  formatCountOrUnmeasured,
  formatDuration,
  formatPassedTotal,
  formatPercentOrUnmeasured,
  formatRatioOrUnmeasured,
  formatTokens,
  historyAxisLabel,
  independentVerificationLabel,
  isMeasuredNumber,
  layoutGroupedBars,
  linearTickValues,
  needsPassRateTrustCaution,
  percentTickValues,
  trustLabelText,
  trustTone,
  verdictLabel,
  verdictTone,
  yMaxForValues,
  yMaxPercent,
} from '../public/comparison-helpers.js';

async function listenEphemeral(app) {
  return app.listen(0, '127.0.0.1');
}

describe('comparison-helpers: 未計測と 0 の区別', () => {
  test('null / undefined は未計測、0 は計測済み', () => {
    assert.equal(isMeasuredNumber(null), false);
    assert.equal(isMeasuredNumber(undefined), false);
    assert.equal(isMeasuredNumber(Number.NaN), false);
    assert.equal(isMeasuredNumber(0), true);
    assert.equal(formatPercentOrUnmeasured(null), UNMEASURED_LABEL);
    assert.equal(formatPercentOrUnmeasured(0), '0%');
    assert.equal(formatPercentOrUnmeasured(95.83), '95.8%');
    assert.equal(formatRatioOrUnmeasured(null), UNMEASURED_LABEL);
    assert.equal(formatRatioOrUnmeasured(0), '0x');
    assert.equal(formatRatioOrUnmeasured(1.75), '1.75x');
    assert.equal(formatCountOrUnmeasured(null), UNMEASURED_LABEL);
    assert.equal(formatCountOrUnmeasured(0), '0');
    assert.equal(formatPassedTotal(null, 4), UNMEASURED_LABEL);
    assert.equal(formatPassedTotal(0, 4), '0/4');
    assert.equal(formatTokens(null), UNMEASURED_LABEL);
    assert.equal(formatTokens(45000), '45,000');
    assert.equal(formatDuration(null), UNMEASURED_LABEL);
    assert.equal(formatDuration(120), '120秒（2分）');
  });

  test('独立検証ラベルはあり/なし/未計測', () => {
    assert.equal(independentVerificationLabel(true), 'あり');
    assert.equal(independentVerificationLabel(false), 'なし');
    assert.equal(independentVerificationLabel(null), UNMEASURED_LABEL);
  });
});

describe('comparison-helpers: trust_level 4区分と caution', () => {
  test('trustTone / trustLabelText の 4 区分', () => {
    assert.equal(trustTone('high'), 'ok');
    assert.equal(trustTone('medium'), 'warning');
    assert.equal(trustTone('low'), 'danger');
    assert.equal(trustTone('unmeasured'), 'muted');
    assert.equal(trustLabelText('high', '高信頼'), '高信頼');
    assert.equal(trustLabelText('medium'), '中');
    assert.equal(trustLabelText('low'), '要確認');
    assert.equal(trustLabelText('unmeasured'), UNMEASURED_LABEL);
  });

  test('合格率 100% かつ trust_level=low だけ caution', () => {
    assert.equal(needsPassRateTrustCaution(100, 'low'), true);
    assert.equal(needsPassRateTrustCaution(100, 'high'), false);
    assert.equal(needsPassRateTrustCaution(99, 'low'), false);
    assert.equal(needsPassRateTrustCaution(null, 'low'), false);
  });
});

describe('comparison-helpers: verdict 6区分', () => {
  test('verdictLabel / verdictTone', () => {
    assert.equal(verdictLabel('baseline'), 'ベースライン');
    assert.equal(verdictLabel('improved'), '改善');
    assert.equal(verdictLabel('regressed'), '悪化');
    assert.equal(verdictLabel('mixed'), '改善・悪化混在');
    assert.equal(verdictLabel('neutral'), '同等');
    assert.equal(verdictLabel('unmeasured'), '比較不可');
    assert.equal(verdictTone('improved'), 'ok');
    assert.equal(verdictTone('regressed'), 'danger');
    assert.equal(verdictTone('mixed'), 'warning');
    assert.equal(verdictTone('baseline'), 'muted');
  });

  test('baselineBadgeText', () => {
    assert.equal(baselineBadgeText('exp-1-base'), 'exp-1-base');
    assert.equal(baselineBadgeText(null), 'ベースライン未設定');
    assert.equal(baselineBadgeText(''), 'ベースライン未設定');
  });
});

describe('comparison-helpers: 棒グラフレイアウト', () => {
  test('null は棒を描かず、0 は計測済みとして高さ 0', () => {
    const layout = layoutGroupedBars(
      [
        { id: 'a', values: [100, null, 0] },
        { id: 'b', values: [null, 50, null] },
      ],
      { width: 300, height: 200, yMax: 100, seriesCount: 3 },
    );
    const byKey = (gi, si) =>
      layout.bars.find((b) => b.groupIndex === gi && b.seriesIndex === si);

    assert.equal(byKey(0, 0).measured, true);
    assert.ok(byKey(0, 0).height > 0);
    assert.equal(byKey(0, 1).measured, false);
    assert.equal(byKey(0, 1).value, null);
    assert.equal(byKey(0, 2).measured, true);
    assert.equal(byKey(0, 2).value, 0);
    assert.equal(byKey(0, 2).height, 0);
    assert.equal(byKey(1, 0).measured, false);
  });

  test('最大値 0 / 全 null でも yMax は安全な正数', () => {
    assert.equal(yMaxForValues([null, null]), 1);
    assert.equal(yMaxForValues([0, 0]), 1);
    assert.ok(yMaxForValues([2, 4]) >= 4);
    assert.equal(yMaxPercent(), 100);
    assert.deepEqual(percentTickValues(), [0, 50, 100]);
    assert.deepEqual(linearTickValues(2), [0, 1, 2]);
  });

  test('1.0x 基準線は yMax に対する 1.0 の位置', () => {
    const layout = layoutGroupedBars([{ id: 'a', values: [2, 1.5] }], {
      width: 200,
      height: 200,
      yMax: 2,
      padding: { top: 20, right: 10, bottom: 40, left: 30 },
    });
    assert.ok(layout.baselineY != null);
    const expected =
      layout.plot.y + layout.plot.height - (1 / layout.yMax) * layout.plot.height;
    assert.equal(layout.baselineY, expected);
  });
});

describe('comparison-helpers: XSS と履歴軸ラベル', () => {
  test('API 由来文字列は escapeHtml で無害化できる', () => {
    const dirty = `<img src=x onerror="alert('xss')">`;
    const escaped = escapeHtml(dirty);
    assert.equal(escaped.includes('<'), false);
    assert.match(escaped, /&lt;img/);
    assert.equal(escapeHtml('exp-1-base'), 'exp-1-base');
  });

  test('historyAxisLabel は wave_id 優先、なければ日付', () => {
    assert.equal(historyAxisLabel({ wave_id: 'wave-01', ts: '2026-12-20T09:00:00.000Z' }), 'wave-01');
    assert.equal(historyAxisLabel({ wave_id: '', ts: '2026-12-20T09:00:00.000Z' }), '2026-12-20');
    assert.equal(historyAxisLabel(null), '');
  });
});

describe('静的配信: 条件比較タブ要素', () => {
  test('GET / に tab-btn-comparison / panel-comparison がある', async () => {
    const app = createServer();
    const addr = await listenEphemeral(app);
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const indexRes = await fetch(`${base}/`);
      assert.equal(indexRes.status, 200);
      const html = await indexRes.text();
      assert.match(html, /id="tab-btn-comparison"/);
      assert.match(html, /data-tab="comparison"/);
      assert.match(html, /id="panel-comparison"/);
      assert.match(html, /id="tab-btn-field"/);
      assert.match(html, /id="tab-btn-roles"/);
      assert.match(html, /id="tab-btn-history"/);
      assert.match(html, /id="tab-btn-inventory"/);

      const helpersRes = await fetch(`${base}/comparison-helpers.js`);
      assert.equal(helpersRes.status, 200);
      const helpers = await helpersRes.text();
      assert.match(helpers, /export function layoutGroupedBars/);
      assert.match(helpers, /export function formatPercentOrUnmeasured/);

      const jsRes = await fetch(`${base}/app.js`);
      assert.equal(jsRes.status, 200);
      const js = await jsRes.text();
      assert.match(js, /renderComparison/);
      assert.match(js, /comparison-helpers\.js/);
      assert.match(js, /合格率 \(%\)/);
      assert.equal(js.includes('innerHTML'), false);

      const dash = await fetch(`${base}/api/dashboard?mode=demo&scope=all`);
      assert.equal(dash.status, 200);
      const body = await dash.json();
      assert.ok(Array.isArray(body.condition_comparison.groups));
      const group = body.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
      assert.ok(group);
      assert.equal(group.baseline_condition_id, 'exp-1-base');
      assert.ok(group.conditions.some((c) => c.condition_id === 'exp-2-current'));
    } finally {
      await app.close();
    }
  });
});
