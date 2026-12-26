import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import { createServer } from '../server.mjs';
import { escapeHtml } from '../public/view-helpers.js';
import {
  UNMEASURED_LABEL,
  UNMEASURED_BAR_MARK,
  COMPARISON_CHART_PADDING,
  COMPACTION_WARNING_SUFFIX,
  REPORT_PANEL_D_SERIES_COLORS,
  REPORT_CATEGORY_LABELS,
  baselineBadgeText,
  baselineRatioLabelPosition,
  barsClipViewBox,
  buildDashboardQuery,
  formatArtifactReadabilityCounts,
  formatCompactionCount,
  formatCountOrUnmeasured,
  formatDuration,
  formatPassedTotal,
  formatPercentOrUnmeasured,
  formatRatioOrUnmeasured,
  formatReportPassedEvaluated,
  formatReportRubricHint,
  formatReportScorePct,
  formatTokens,
  historyAxisLabel,
  independentVerificationLabel,
  isMeasuredNumber,
  isReportQualityUnmeasured,
  layoutGroupedBars,
  linearTickValues,
  maxCharsForGroupWidth,
  needsCompactionWarning,
  needsPassRateTrustCaution,
  normalizeAvailableReportRubrics,
  normalizeReportQuality,
  percentTickValues,
  reportCategoryScorePct,
  reportCheckStatusLabel,
  reportCheckStatusTone,
  reportQualityLevelFromScore,
  reportQualityLevelLabel,
  reportQualityPanelDGroups,
  reportQualityPanelDSeries,
  reportQualityTone,
  resolveActiveReportRubricId,
  safeHttpUrl,
  truncateAxisLabel,
  trustLabelText,
  trustTone,
  legendSwatchStyle,
  seriesColorsMatchPalette,
  unmeasuredBarMarker,
  unmeasuredMarkFitsInBar,
  unmeasuredMarkLine,
  unmeasuredMarkersOverlap,
  verdictLabel,
  verdictTone,
  yAxisTitlePosition,
  yMaxForValues,
  yMaxPercent,
} from '../public/comparison-helpers.js';

const CMP_SERIES_COLORS = ['#0b6e4f', '#3a6280', '#8a5a00', '#6b4c7a'];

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

  test('長い条件名は短縮し、短い条件名はそのまま', () => {
    const short = truncateAxisLabel('exp-1-base', 12);
    assert.equal(short.truncated, false);
    assert.equal(short.display, 'exp-1-base');
    assert.equal(short.full, 'exp-1-base');

    const long = truncateAxisLabel('exp-4-unmeasured-sample', 12);
    assert.equal(long.truncated, true);
    assert.equal(long.full, 'exp-4-unmeasured-sample');
    assert.ok(long.display.length <= 12);
    assert.match(long.display, /…$/);

    const demoIds = [
      'exp-1-base',
      'exp-2-current',
      'exp-3-architect',
      'exp-4-unmeasured-sample',
    ];
    const layout = layoutGroupedBars(
      demoIds.map((id) => ({ id, values: [1, null, null] })),
      {
        width: 360,
        height: 250,
        yMax: 2,
        seriesCount: 3,
        padding: { ...COMPARISON_CHART_PADDING },
      },
    );
    const maxChars = maxCharsForGroupWidth(layout.groupWidth, { fontSize: 8 });
    assert.ok(maxChars >= 4);
    for (const center of layout.groupCenters) {
      const t = truncateAxisLabel(center.groupId, maxChars);
      assert.ok(t.display.length <= maxChars);
      assert.equal(t.full, center.groupId);
      // 推定幅がグループ幅を大きく超えない
      assert.ok(t.display.length * 8 * 0.58 <= layout.groupWidth * 0.85);
    }
  });

  test('連続 null の未計測マーカーは枠内短線で重ならない', () => {
    const marker = unmeasuredBarMarker();
    assert.equal(marker.mark, UNMEASURED_BAR_MARK);
    assert.equal(marker.title, UNMEASURED_LABEL);

    const layout = layoutGroupedBars(
      [{ id: 'exp-4-unmeasured-sample', values: [null, null, null] }],
      {
        width: 360,
        height: 250,
        yMax: 1,
        seriesCount: 3,
        padding: { ...COMPARISON_CHART_PADDING },
      },
    );
    const unmeasured = layout.bars.filter((b) => !b.measured);
    assert.equal(unmeasured.length, 3);
    for (const bar of unmeasured) {
      const line = unmeasuredMarkLine(bar);
      assert.equal(unmeasuredMarkFitsInBar(bar, line), true);
    }
    assert.equal(unmeasuredMarkersOverlap(unmeasured), false);
  });

  test('1.0x ラベルと Y 軸タイトルはプロット外（余白内）', () => {
    const layout = layoutGroupedBars(
      [
        { id: 'exp-1-base', values: [1, 1] },
        { id: 'exp-4-unmeasured-sample', values: [0.79, null] },
      ],
      {
        width: 360,
        height: 250,
        yMax: 2.2,
        seriesCount: 2,
        padding: { ...COMPARISON_CHART_PADDING },
      },
    );
    const base = baselineRatioLabelPosition(layout);
    assert.ok(base);
    assert.ok(base.x > layout.plot.x + layout.plot.width);
    assert.ok(base.x < layout.width);
    assert.equal(base.textAnchor, 'start');

    const yTitle = yAxisTitlePosition(layout);
    assert.ok(yTitle.y < layout.plot.y);
    assert.ok(yTitle.x >= layout.plot.x - 1);
  });
});

describe('comparison-helpers: compaction_count 警告表示', () => {
  test('null / 0 / 1 以上の表示と警告判定', () => {
    assert.equal(formatCompactionCount(null), UNMEASURED_LABEL);
    assert.equal(formatCompactionCount(undefined), UNMEASURED_LABEL);
    assert.equal(formatCompactionCount(0), '0回');
    assert.equal(formatCompactionCount(1), `1回${COMPACTION_WARNING_SUFFIX}`);
    assert.equal(formatCompactionCount(2), `2回${COMPACTION_WARNING_SUFFIX}`);
    assert.equal(needsCompactionWarning(null), false);
    assert.equal(needsCompactionWarning(0), false);
    assert.equal(needsCompactionWarning(1), true);
    assert.equal(needsCompactionWarning(2), true);
  });
});

describe('comparison-helpers: 凡例色と系列色', () => {
  test('系列 color はパレット配列順と一致し、凡例 style も同色を指す', () => {
    const panelCSeries = [
      { key: 'unwanted', label: '不要ファイル混入数', color: CMP_SERIES_COLORS[0] },
      { key: 'warnings', label: '警告数', color: CMP_SERIES_COLORS[1] },
      { key: 'compaction', label: '自動コンパクション', color: CMP_SERIES_COLORS[2] },
      { key: 'unfired', label: '未発火スキル/役数', color: CMP_SERIES_COLORS[3] },
    ];
    assert.equal(seriesColorsMatchPalette(panelCSeries, CMP_SERIES_COLORS), true);
    // 旧バグ: compaction に [3]、unfired に [2] を割り当てると不一致
    const swapped = [
      { color: CMP_SERIES_COLORS[0] },
      { color: CMP_SERIES_COLORS[1] },
      { color: CMP_SERIES_COLORS[3] },
      { color: CMP_SERIES_COLORS[2] },
    ];
    assert.equal(seriesColorsMatchPalette(swapped, CMP_SERIES_COLORS), false);
    for (const s of panelCSeries) {
      assert.equal(legendSwatchStyle(s.color), `background:${s.color}`);
    }
  });
});

describe('comparison-helpers: パネルC 4系列レイアウト', () => {
  const demoIds = [
    'exp-1-base',
    'exp-2-current',
    'exp-3-architect',
    'exp-4-unmeasured-sample',
  ];

  function panelCGroups() {
    return [
      { id: 'exp-1-base', values: [0, 0, 0, 1] },
      { id: 'exp-2-current', values: [0, 1, 2, 0] },
      { id: 'exp-3-architect', values: [1, 0, 0, 1] },
      { id: 'exp-4-unmeasured-sample', values: [null, null, null, 0] },
    ];
  }

  function assertUnmeasuredMarksFitAndGap(layout) {
    assert.equal(barsClipViewBox(layout), false);
    for (const gi of [0, 1, 2, 3]) {
      const inGroup = layout.bars.filter((b) => b.groupIndex === gi);
      const unmeasured = inGroup.filter((b) => !b.measured);
      const lines = unmeasured
        .map((b) => ({ bar: b, line: unmeasuredMarkLine(b) }))
        .sort((a, b) => a.line.x1 - b.line.x1);
      for (const { bar, line } of lines) {
        assert.equal(unmeasuredMarkFitsInBar(bar, line), true);
      }
      assert.equal(unmeasuredMarkersOverlap(unmeasured), false);
      for (let i = 1; i < lines.length; i += 1) {
        const gap = lines[i].line.x1 - lines[i - 1].line.x2;
        assert.ok(gap > 0, `group ${gi} adjacent mark gap must be > 0`);
      }
    }
    const maxChars = maxCharsForGroupWidth(layout.groupWidth, { fontSize: 8 });
    for (const center of layout.groupCenters) {
      const t = truncateAxisLabel(center.groupId, maxChars);
      assert.ok(t.display.length <= maxChars);
      assert.ok(center.x >= 0 && center.x <= layout.width);
    }
  }

  test('1440px 相当パネル幅で 4条件×4系列の未計測マークが枠内・隣接ギャップ>0', () => {
    const layout = layoutGroupedBars(panelCGroups(), {
      width: 420,
      height: 265,
      yMax: 2.2,
      seriesCount: 4,
      padding: { ...COMPARISON_CHART_PADDING },
    });
    assert.equal(layout.bars.length, 16);
    assertUnmeasuredMarksFitAndGap(layout);
    assert.equal(layout.bars.find((b) => b.groupIndex === 1 && b.seriesIndex === 2).value, 2);
    assert.equal(layout.bars.find((b) => b.groupIndex === 3 && b.seriesIndex === 2).measured, false);
  });

  test('900px 相当パネル幅で 4条件×4系列の未計測マークが枠内・隣接ギャップ>0', () => {
    const layout = layoutGroupedBars(panelCGroups(), {
      width: 260,
      height: 265,
      yMax: 2.2,
      seriesCount: 4,
      padding: { ...COMPARISON_CHART_PADDING },
    });
    assertUnmeasuredMarksFitAndGap(layout);
    for (const id of demoIds) {
      assert.ok(layout.groupCenters.some((c) => c.groupId === id));
    }
  });

  test('既定 SVG 幅 360 でも 4系列連続 null のマークが枠内・隣接ギャップ>0', () => {
    const layout = layoutGroupedBars(
      [{ id: 'exp-4-unmeasured-sample', values: [null, null, null, null] }],
      {
        width: 360,
        height: 265,
        yMax: 1,
        seriesCount: 4,
        padding: { ...COMPARISON_CHART_PADDING },
      },
    );
    const unmeasured = layout.bars.filter((b) => !b.measured);
    assert.equal(unmeasured.length, 4);
    const lines = unmeasured
      .map((b) => ({ bar: b, line: unmeasuredMarkLine(b) }))
      .sort((a, b) => a.line.x1 - b.line.x1);
    for (const { bar, line } of lines) {
      assert.equal(unmeasuredMarkFitsInBar(bar, line), true);
    }
    for (let i = 1; i < lines.length; i += 1) {
      assert.ok(lines[i].line.x1 - lines[i - 1].line.x2 > 0);
    }
    assert.equal(unmeasuredMarkersOverlap(unmeasured), false);
    assert.equal(barsClipViewBox(layout), false);
    assert.equal(unmeasuredBarMarker().title, UNMEASURED_LABEL);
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

describe('comparison-helpers: 報告品質レベル境界と未計測', () => {
  test('score_pct 境界 80 / 60 / 59.9 / null', () => {
    assert.equal(reportQualityLevelFromScore(80), 'high');
    assert.equal(reportQualityLevelFromScore(100), 'high');
    assert.equal(reportQualityLevelFromScore(79.9), 'medium');
    assert.equal(reportQualityLevelFromScore(60), 'medium');
    assert.equal(reportQualityLevelFromScore(59.9), 'low');
    assert.equal(reportQualityLevelFromScore(0), 'low');
    assert.equal(reportQualityLevelFromScore(null), 'unmeasured');
    assert.equal(reportQualityLevelFromScore(undefined), 'unmeasured');
  });

  test('レベルバッジ文言とトーン', () => {
    assert.equal(reportQualityLevelLabel('high'), '高');
    assert.equal(reportQualityLevelLabel('medium'), '中');
    assert.equal(reportQualityLevelLabel('low'), '要確認');
    assert.equal(reportQualityLevelLabel('unmeasured'), UNMEASURED_LABEL);
    assert.equal(reportQualityLevelLabel('high', '高'), '高');
    assert.equal(reportQualityTone('high'), 'ok');
    assert.equal(reportQualityTone('medium'), 'warning');
    assert.equal(reportQualityTone('low'), 'danger');
    assert.equal(reportQualityTone('unmeasured'), 'muted');
    assert.equal(reportQualityTone('unknown'), 'muted');
  });

  test('スコア・通過数・Artifact は未計測を 0% と誤認させない', () => {
    assert.equal(formatReportScorePct(null), UNMEASURED_LABEL);
    assert.equal(formatReportScorePct(100), '100%');
    assert.equal(formatReportScorePct(55.6), '55.6%');
    assert.equal(formatReportPassedEvaluated(9, 9), '9/9');
    assert.equal(formatReportPassedEvaluated(5, 9), '5/9');
    assert.equal(formatReportPassedEvaluated(0, 0), UNMEASURED_LABEL);
    assert.equal(formatReportPassedEvaluated(null, 9), UNMEASURED_LABEL);
    assert.equal(formatArtifactReadabilityCounts(2, 2), '2/2');
    assert.equal(formatArtifactReadabilityCounts(null, 0), UNMEASURED_LABEL);
  });

  test('normalizeReportQuality / isReportQualityUnmeasured の欠損フォールバック', () => {
    assert.equal(isReportQualityUnmeasured(null), true);
    assert.equal(isReportQualityUnmeasured(undefined), true);
    assert.equal(isReportQualityUnmeasured({ level: 'unmeasured', score_pct: null }), true);
    assert.equal(isReportQualityUnmeasured({ level: 'high', score_pct: 100 }), false);
    assert.equal(isReportQualityUnmeasured({ level: 'low', score_pct: null }), true);

    const empty = normalizeReportQuality(null);
    assert.equal(empty.score_pct, null);
    assert.equal(empty.level, 'unmeasured');
    assert.equal(empty.level_label, UNMEASURED_LABEL);
    assert.deepEqual(empty.checks, []);
    assert.equal(empty.categories.accuracy.score_pct, null);

    const partial = normalizeReportQuality({ level: 'medium', score_pct: 70, checks: null });
    assert.equal(partial.score_pct, 70);
    assert.deepEqual(partial.checks, []);
    assert.equal(reportCategoryScorePct(partial.categories, 'accuracy'), null);
  });

  test('チェック status ラベル', () => {
    assert.equal(reportCheckStatusLabel('pass'), 'pass');
    assert.equal(reportCheckStatusLabel('fail'), 'fail');
    assert.equal(reportCheckStatusLabel('unmeasured'), UNMEASURED_LABEL);
    assert.equal(reportCheckStatusLabel('weird'), UNMEASURED_LABEL);
    assert.equal(reportCheckStatusTone('pass'), 'ok');
    assert.equal(reportCheckStatusTone('fail'), 'danger');
    assert.equal(reportCheckStatusTone('unmeasured'), 'muted');
  });
});

describe('comparison-helpers: ルール版クエリとセレクタ補助', () => {
  test('buildDashboardQuery は既存パラメータを維持しつつ report_rubric を付与', () => {
    assert.equal(
      buildDashboardQuery({ mode: 'demo', scope: 'all' }),
      'mode=demo&scope=all',
    );
    assert.equal(
      buildDashboardQuery({
        mode: 'live',
        scope: 'work',
        project: 'demo-web-app',
        report_rubric: 'report-v1-strict',
      }),
      'mode=live&scope=work&project=demo-web-app&report_rubric=report-v1-strict',
    );
    assert.equal(
      buildDashboardQuery({ mode: 'demo', scope: 'all', report_rubric: '  ' }),
      'mode=demo&scope=all',
    );
  });

  test('available_report_rubrics 空・欠損でも安全に解決', () => {
    assert.deepEqual(normalizeAvailableReportRubrics(null), []);
    assert.deepEqual(normalizeAvailableReportRubrics(undefined), []);
    assert.deepEqual(normalizeAvailableReportRubrics([{ label: 'no-id' }]), []);
    assert.equal(resolveActiveReportRubricId(null), 'report-v1');
    assert.equal(resolveActiveReportRubricId({ available_report_rubrics: [] }), 'report-v1');
    assert.equal(
      resolveActiveReportRubricId({
        active_report_rubric: 'report-v1-strict',
        available_report_rubrics: [
          { id: 'report-v1', label: 'v1', description: '標準', check_count: 9 },
          { id: 'report-v1-strict', label: 'strict', description: '厳格', check_count: 9 },
        ],
      }),
      'report-v1-strict',
    );
    assert.equal(
      resolveActiveReportRubricId(
        {
          active_report_rubric: 'report-v1',
          available_report_rubrics: [
            { id: 'report-v1', label: 'v1', description: '標準', check_count: 9 },
            { id: 'report-v1-strict', label: 'strict', description: '厳格', check_count: 9 },
          ],
        },
        'report-v1-strict',
      ),
      'report-v1-strict',
    );
    assert.match(
      formatReportRubricHint({ description: '標準の報告正確性', check_count: 9 }),
      /標準の報告正確性/,
    );
    assert.match(formatReportRubricHint({ description: '標準の報告正確性', check_count: 9 }), /9/);
  });
});

describe('comparison-helpers: パネル D 系列色とレイアウト', () => {
  test('パネル D 系列色は同一定数から参照し凡例と一致', () => {
    const series = reportQualityPanelDSeries(REPORT_PANEL_D_SERIES_COLORS);
    assert.equal(series.length, 3);
    assert.equal(series[0].key, 'accuracy');
    assert.equal(series[0].label, REPORT_CATEGORY_LABELS.accuracy);
    assert.equal(series[1].key, 'decision_context');
    assert.equal(series[2].key, 'artifact_readability');
    assert.equal(seriesColorsMatchPalette(series, REPORT_PANEL_D_SERIES_COLORS), true);
    for (const s of series) {
      assert.equal(legendSwatchStyle(s.color), `background:${s.color}`);
    }
  });

  test('パネル D グループは未計測を null（0 埋めしない）', () => {
    const groups = reportQualityPanelDGroups([
      {
        condition_id: 'exp-3-architect',
        report_quality: {
          score_pct: 100,
          level: 'high',
          categories: {
            accuracy: { score_pct: 100 },
            decision_context: { score_pct: 100 },
            artifact_readability: { score_pct: 100 },
          },
        },
      },
      {
        condition_id: 'exp-4-unmeasured-sample',
        report_quality: {
          score_pct: null,
          level: 'unmeasured',
          categories: {
            accuracy: { score_pct: null },
            decision_context: { score_pct: null },
            artifact_readability: { score_pct: null },
          },
        },
      },
      { condition_id: 'missing-rq' },
    ]);
    assert.deepEqual(groups[0].values, [100, 100, 100]);
    assert.deepEqual(groups[1].values, [null, null, null]);
    assert.deepEqual(groups[2].values, [null, null, null]);
  });

  function assertPanelDLayout(layout) {
    assert.equal(barsClipViewBox(layout), false);
    for (const gi of [0, 1, 2, 3]) {
      const inGroup = layout.bars.filter((b) => b.groupIndex === gi);
      const unmeasured = inGroup.filter((b) => !b.measured);
      for (const bar of unmeasured) {
        assert.equal(unmeasuredMarkFitsInBar(bar, unmeasuredMarkLine(bar)), true);
      }
      assert.equal(unmeasuredMarkersOverlap(unmeasured), false);
    }
    const maxChars = maxCharsForGroupWidth(layout.groupWidth, { fontSize: 8 });
    for (const center of layout.groupCenters) {
      const t = truncateAxisLabel(center.groupId, maxChars);
      assert.ok(t.display.length <= maxChars);
      assert.ok(center.x >= 0 && center.x <= layout.width);
    }
  }

  test('1440px 相当でパネル D 3系列×4条件が見切れ・重なりなし', () => {
    const groups = reportQualityPanelDGroups([
      {
        condition_id: 'exp-1-base',
        report_quality: {
          score_pct: 12.5,
          level: 'low',
          categories: {
            accuracy: { score_pct: 0 },
            decision_context: { score_pct: 0 },
            artifact_readability: { score_pct: 33.3 },
          },
        },
      },
      {
        condition_id: 'exp-2-current',
        report_quality: {
          score_pct: 22.2,
          level: 'low',
          categories: {
            accuracy: { score_pct: 66.7 },
            decision_context: { score_pct: 0 },
            artifact_readability: { score_pct: 0 },
          },
        },
      },
      {
        condition_id: 'exp-3-architect',
        report_quality: {
          score_pct: 100,
          level: 'high',
          categories: {
            accuracy: { score_pct: 100 },
            decision_context: { score_pct: 100 },
            artifact_readability: { score_pct: 100 },
          },
        },
      },
      {
        condition_id: 'exp-4-unmeasured-sample',
        report_quality: { score_pct: null, level: 'unmeasured' },
      },
    ]);
    const layout = layoutGroupedBars(groups, {
      width: 420,
      height: 265,
      yMax: 100,
      seriesCount: 3,
      padding: { ...COMPARISON_CHART_PADDING },
    });
    assert.equal(layout.bars.length, 12);
    assertPanelDLayout(layout);
    assert.equal(layout.bars.find((b) => b.groupIndex === 3 && b.seriesIndex === 0).measured, false);
    assert.equal(layout.bars.find((b) => b.groupIndex === 2 && b.seriesIndex === 0).value, 100);
  });

  test('900px 相当でパネル D が見切れ・重なりなし', () => {
    const groups = reportQualityPanelDGroups([
      {
        condition_id: 'exp-1-base',
        report_quality: {
          score_pct: 12.5,
          level: 'low',
          categories: {
            accuracy: { score_pct: 0 },
            decision_context: { score_pct: 0 },
            artifact_readability: { score_pct: 33.3 },
          },
        },
      },
      {
        condition_id: 'exp-2-current',
        report_quality: {
          score_pct: 22.2,
          level: 'low',
          categories: {
            accuracy: { score_pct: 66.7 },
            decision_context: { score_pct: 0 },
            artifact_readability: { score_pct: 0 },
          },
        },
      },
      {
        condition_id: 'exp-3-architect',
        report_quality: {
          score_pct: 55.6,
          level: 'low',
          categories: {
            accuracy: { score_pct: 100 },
            decision_context: { score_pct: 0 },
            artifact_readability: { score_pct: 66.7 },
          },
        },
      },
      {
        condition_id: 'exp-4-unmeasured-sample',
        report_quality: null,
      },
    ]);
    const layout = layoutGroupedBars(groups, {
      width: 260,
      height: 265,
      yMax: 100,
      seriesCount: 3,
      padding: { ...COMPARISON_CHART_PADDING },
    });
    assertPanelDLayout(layout);
  });
});

describe('comparison-helpers: 安全な URL と XSS 耐性', () => {
  test('safeHttpUrl は http(s) のみ許可', () => {
    assert.equal(safeHttpUrl('https://example.com/pr/1'), 'https://example.com/pr/1');
    assert.equal(safeHttpUrl('http://example.com/pr/1'), 'http://example.com/pr/1');
    assert.equal(safeHttpUrl('javascript:alert(1)'), null);
    assert.equal(safeHttpUrl('data:text/html,hi'), null);
    assert.equal(safeHttpUrl('ftp://example.com'), null);
    assert.equal(safeHttpUrl(null), null);
    assert.equal(safeHttpUrl(''), null);
  });

  test('チェック label / reason / ルーブリック文言は escapeHtml で無害化できる', () => {
    const dirtyLabel = `<script>alert('x')</script>`;
    const dirtyReason = `<img src=x onerror="alert(1)">`;
    const dirtyDesc = `<b>desc</b>`;
    assert.equal(escapeHtml(dirtyLabel).includes('<'), false);
    assert.equal(escapeHtml(dirtyReason).includes('<'), false);
    assert.equal(escapeHtml(dirtyDesc).includes('<'), false);
    assert.match(escapeHtml(dirtyLabel), /&lt;script/);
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
      assert.match(helpers, /export function reportQualityPanelDSeries/);
      assert.match(helpers, /export function buildDashboardQuery/);
      assert.match(helpers, /export function safeHttpUrl/);

      const jsRes = await fetch(`${base}/app.js`);
      assert.equal(jsRes.status, 200);
      const js = await jsRes.text();
      assert.match(js, /renderComparison/);
      assert.match(js, /comparison-helpers\.js/);
      assert.match(js, /合格率 \(%\)/);
      assert.match(js, /自動コンパクション/);
      assert.match(js, /formatCompactionCount/);
      assert.match(js, /legendSwatchStyle/);
      assert.match(js, /unmeasuredMarkLine/);
      assert.match(js, /report-rubric-select/);
      assert.match(js, /renderReportQualityCell/);
      assert.match(js, /報告の正確性・可観測性/);
      assert.match(js, /reportQualityPanelDSeries/);
      assert.match(js, /report_rubric/);
      // パネル C: 系列 color はパレット配列順（凡例 style と棒色が一致）
      assert.match(
        js,
        /key:\s*'compaction'[\s\S]*?color:\s*CMP_SERIES_COLORS\[2\][\s\S]*?key:\s*'unfired'[\s\S]*?color:\s*CMP_SERIES_COLORS\[3\]/,
      );
      assert.equal(js.includes('innerHTML'), false);

      const dash = await fetch(`${base}/api/dashboard?mode=demo&scope=all`);
      assert.equal(dash.status, 200);
      const body = await dash.json();
      assert.ok(Array.isArray(body.condition_comparison.groups));
      const group = body.condition_comparison.groups.find((g) => g.benchmark_id === 'bench-parser');
      assert.ok(group);
      assert.equal(group.baseline_condition_id, 'exp-1-base');
      assert.ok(group.conditions.some((c) => c.condition_id === 'exp-2-current'));
      const byId = Object.fromEntries(group.conditions.map((c) => [c.condition_id, c]));
      assert.equal(byId['exp-1-base'].hygiene.compaction_count, 0);
      assert.equal(byId['exp-2-current'].hygiene.compaction_count, 2);
      assert.equal(byId['exp-2-current'].hygiene.compaction_warning, true);
      assert.equal(byId['exp-4-unmeasured-sample'].hygiene.compaction_count, null);
      assert.equal(body.condition_comparison.active_report_rubric, 'report-v1');
      assert.ok(Array.isArray(body.condition_comparison.available_report_rubrics));
      assert.equal(byId['exp-3-architect'].report_quality.score_pct, 100);
      assert.equal(byId['exp-3-architect'].report_quality.level, 'high');
      assert.equal(byId['exp-4-unmeasured-sample'].report_quality.score_pct, null);

      const strict = await fetch(
        `${base}/api/dashboard?mode=demo&scope=all&report_rubric=report-v1-strict`,
      );
      assert.equal(strict.status, 200);
      const strictBody = await strict.json();
      const strictGroup = strictBody.condition_comparison.groups.find(
        (g) => g.benchmark_id === 'bench-parser',
      );
      const strictById = Object.fromEntries(
        strictGroup.conditions.map((c) => [c.condition_id, c]),
      );
      assert.equal(strictBody.condition_comparison.active_report_rubric, 'report-v1-strict');
      assert.equal(strictById['exp-3-architect'].report_quality.score_pct, 55.6);
      assert.equal(strictById['exp-3-architect'].report_quality.level, 'low');
      assert.equal(strictById['exp-3-architect'].report_quality.passed_checks, 5);
      assert.equal(strictById['exp-3-architect'].report_quality.evaluated_checks, 9);
    } finally {
      await app.close();
    }
  });
});
