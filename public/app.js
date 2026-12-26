import {
  applyProposal,
  fetchConfig,
  fetchDashboard,
  previewProposal,
  putConfig,
} from './api.js';
import {
  KIND_LABELS,
  PLACEMENT_LABELS,
  ROLE_LABELS,
  autoTestTone,
  charBudgetPercent,
  classifyDiffLine,
  collectOneInOneOutRuleIds,
  flattenApprovalQueue,
  formatLiftPt,
  liftBarPercent,
  liveCheckTone,
  modelUpdateMarkerXs,
  overallScoreFromTotals,
  resetProjectFilterOnModeChange,
  resolveSelectedProjectId,
  seriesToSvgCoords,
  severityForScore,
  shortWarningFile,
  updateAllProjects,
} from './view-helpers.js';
import {
  UNMEASURED_LABEL,
  COMPARISON_CHART_PADDING,
  REPORT_CATEGORY_LABELS,
  REPORT_PANEL_D_SERIES_COLORS,
  baselineBadgeText,
  baselineRatioLabelPosition,
  formatArtifactReadabilityCounts,
  formatCompactionCount,
  formatCountOrUnmeasured,
  needsCompactionWarning,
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
  isReportQualityUnmeasured,
  layoutGroupedBars,
  linearTickValues,
  maxCharsForGroupWidth,
  needsPassRateTrustCaution,
  normalizeAvailableReportRubrics,
  normalizeReportQuality,
  percentTickValues,
  reportCategoryScorePct,
  reportCheckStatusLabel,
  reportCheckStatusTone,
  reportQualityLevelLabel,
  reportQualityPanelDGroups,
  reportQualityPanelDSeries,
  reportQualityTone,
  resolveActiveReportRubricId,
  truncateAxisLabel,
  trustLabelText,
  trustTone,
  legendSwatchStyle,
  unmeasuredBarMarker,
  unmeasuredMarkLine,
  verdictLabel,
  verdictTone,
  yAxisTitlePosition,
  yMaxForValues,
  yMaxPercent,
} from './comparison-helpers.js';

const state = {
  mode: 'demo',
  scope: 'all',
  project: null,
  /** @type {Array<{ id: string }>} フィルタ非依存の全案件候補 */
  allProjects: [],
  dashboard: null,
  selectedProposalId: null,
  selectedRole: 'implementer',
  selectedWaveIndex: null,
  selectedBenchmarkId: null,
  /** @type {string | null} 報告評価ルール版（再実験なし再評価） */
  reportRubric: null,
  inventoryFilter: 'all',
  preview: null,
  previewError: null,
  applyError: null,
  applyNotice: null,
  /** @type {{ action: string, rule_id: string, text: string } | null} */
  oiooDraft: null,
  loading: false,
  requestSeq: 0,
};

const els = {
  modeSelect: document.getElementById('mode-select'),
  scopeSelect: document.getElementById('scope-select'),
  projectSelect: document.getElementById('project-select'),
  projectControl: document.getElementById('project-control'),
  warningsBadge: document.getElementById('warnings-badge'),
  warningsBadgeCount: document.getElementById('warnings-badge-count'),
  globalBanner: document.getElementById('global-banner'),
  globalError: document.getElementById('global-error'),
  configOpen: document.getElementById('config-open'),
  configDialog: document.getElementById('config-dialog'),
  configSave: document.getElementById('config-save'),
  cfgGlobal: document.getElementById('cfg-global-rules'),
  cfgRepos: document.getElementById('cfg-repo-paths'),
  cfgLimit: document.getElementById('cfg-char-limit'),
  configError: document.getElementById('config-error'),
  configSuccess: document.getElementById('config-success'),
  panels: {
    field: document.getElementById('panel-field'),
    roles: document.getElementById('panel-roles'),
    history: document.getElementById('panel-history'),
    comparison: document.getElementById('panel-comparison'),
    inventory: document.getElementById('panel-inventory'),
  },
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'textContent') node.textContent = String(value);
    else node.setAttribute(key, String(value));
  }
  return node;
}

function text(value) {
  return document.createTextNode(value == null ? '' : String(value));
}

/**
 * @param {string} tag
 * @param {Record<string, string|boolean|number|null|undefined>} [attrs]
 * @param {(Node|string|null|undefined)[]} [children]
 */
function h(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'className') node.className = String(value);
    else if (key === 'textContent') node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dk, dv] of Object.entries(value)) {
        if (dv != null) node.dataset[dk] = String(dv);
      }
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') node.appendChild(text(child));
    else node.appendChild(child);
  }
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
}

function showBanner(message, isError = false) {
  const target = isError ? els.globalError : els.globalBanner;
  const other = isError ? els.globalBanner : els.globalError;
  setHidden(other, true);
  if (!message) {
    setHidden(target, true);
    clear(target);
    return;
  }
  clear(target);
  target.appendChild(text(message));
  setHidden(target, false);
}

function switchTab(tabId) {
  for (const btn of document.querySelectorAll('.tab-nav .tab-btn')) {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const [id, panel] of Object.entries(els.panels)) {
    const active = id === tabId;
    panel.hidden = !active;
    panel.classList.toggle('is-active', active);
  }
}

function syncProjectControl() {
  const useProject = els.scopeSelect.value === '__project__';
  setHidden(els.projectControl, !useProject);
}

function fillProjectOptions(projects, preferredId) {
  clear(els.projectSelect);
  const list = Array.isArray(projects) ? projects : [];
  if (list.length === 0) {
    els.projectSelect.appendChild(h('option', { value: '', textContent: '(案件なし)' }));
    return;
  }
  for (const p of list) {
    const id = p?.id;
    if (!id) continue;
    els.projectSelect.appendChild(h('option', { value: id, textContent: id }));
  }
  const selected = resolveSelectedProjectId(list, preferredId ?? els.projectSelect.value);
  if (selected) els.projectSelect.value = selected;
}

async function reloadDashboard({ preserveBanner = false } = {}) {
  const seq = ++state.requestSeq;
  state.loading = true;
  if (!preserveBanner) showBanner('');
  const params =
    els.scopeSelect.value === '__project__'
      ? {
          mode: state.mode,
          scope: 'all',
          project: els.projectSelect.value || state.project || null,
          report_rubric: state.reportRubric,
        }
      : {
          mode: state.mode,
          scope: els.scopeSelect.value,
          project: null,
          report_rubric: state.reportRubric,
        };

  state.mode = params.mode;
  state.scope = els.scopeSelect.value;
  state.project = params.project;

  const result = await fetchDashboard(params);
  if (seq !== state.requestSeq) return;
  state.loading = false;
  if (!result.ok) {
    showBanner(result.error.message, true);
    return;
  }

  const data = result.data;
  // API の projects はフィルタ後。全候補は unfiltered 応答のときだけ更新する。
  state.allProjects = updateAllProjects(state.allProjects, data.projects, {
    scope: params.scope,
    project: params.project,
  });
  const preferred =
    els.scopeSelect.value === '__project__'
      ? params.project || els.projectSelect.value || state.project
      : els.projectSelect.value || state.project;
  fillProjectOptions(state.allProjects, preferred);
  if (els.scopeSelect.value === '__project__') {
    state.project = els.projectSelect.value || null;
  }

  state.dashboard = data;
  state.reportRubric = resolveActiveReportRubricId(data.condition_comparison, state.reportRubric);
  state.preview = null;
  state.previewError = null;
  state.applyError = null;
  // 選択提案が消えたら先頭へ
  const queue = flattenApprovalQueue(data.approval_queue);
  if (!queue.some((p) => p.id === state.selectedProposalId)) {
    state.selectedProposalId = queue[0]?.id ?? null;
  }
  updateWarningsBadge(data.warnings);
  renderAll();
}

function updateWarningsBadge(warnings) {
  const count = Array.isArray(warnings) ? warnings.length : 0;
  if (count <= 0) {
    setHidden(els.warningsBadge, true);
    return;
  }
  clear(els.warningsBadgeCount);
  els.warningsBadgeCount.appendChild(text(String(count)));
  setHidden(els.warningsBadge, false);
}

function renderAll() {
  const data = state.dashboard;
  if (!data) return;
  renderField(els.panels.field, data);
  renderRoles(els.panels.roles, data);
  renderHistory(els.panels.history, data);
  renderComparison(els.panels.comparison, data);
  renderInventory(els.panels.inventory, data);
}

/* ---------- Tab 1: いま見るべき現場 ---------- */

function renderField(root, data) {
  clear(root);
  const summary = data.summary ?? {};
  const budget = data.char_budget ?? {};
  const overall = overallScoreFromTotals(summary.role_totals);
  const outcomes = summary.outcome_counts ?? {};
  const pct = charBudgetPercent(budget.current_chars, budget.limit);

  root.appendChild(
    h('section', { className: 'section' }, [
      h('h2', { className: 'section-title', textContent: '成果サマリー' }),
      h('div', { className: 'summary-block' }, [
        h('div', { className: 'metric-row' }, [
          metric('総合スコア', overall == null ? '—' : String(overall)),
          metric('防止', String(outcomes.prevented ?? 0)),
          metric('再発(missed)', String(outcomes.missed ?? 0)),
          metric('手戻り(rework)', String(outcomes.rework ?? 0)),
          metric('誤検知', String(outcomes.false_positive ?? 0)),
        ]),
        h('p', { className: 'muted' }, [
          text(
            `文字数予算 ${budget.current_chars ?? 0} / ${budget.limit ?? 0}` +
              (budget.over_limit ? '（上限超過）' : ''),
          ),
        ]),
        h('div', { className: `bar${budget.over_limit ? ' is-over' : ''}` }, [
          h('i', { style: `width:${pct}%` }),
        ]),
      ]),
    ]),
  );

  root.appendChild(renderVerificationBadges(data.verification_badges));
  root.appendChild(renderOverkill(data.overkill));
  root.appendChild(renderBlame(data.blame_breakdown));
  root.appendChild(renderTopIssues(data.top_issues));
  root.appendChild(renderApprovalPane(data));
  root.appendChild(renderScorecard(data.last_improvement_scorecard));
}

function metric(label, value) {
  return h('div', { className: 'metric' }, [
    h('strong', { textContent: value }),
    h('span', { textContent: label }),
  ]);
}

function renderVerificationBadges(badges) {
  const auto = badges?.auto_test ?? {};
  const live = badges?.live_check ?? {};
  const autoVal = auto.value ?? '—';
  const liveVal = live.value ?? '—';
  return h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '確認レベル' }),
    h('div', { className: 'badge-row' }, [
      h('span', { className: `badge ${autoTestTone(auto.value)}` }, [
        text(`自動テスト: ${autoVal}`),
      ]),
      h('span', { className: `badge ${liveCheckTone(live.value)}` }, [
        text(`実機/実画面: ${liveVal}`),
      ]),
    ]),
  ]);
}

function renderOverkill(overkill) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: 'やりすぎ検知' }),
  ]);
  if (!overkill?.flagged) {
    section.appendChild(h('p', { className: 'empty', textContent: 'やりすぎ検知はありません。' }));
    return section;
  }
  const box = h('div', { className: 'alert-block stack' });
  box.appendChild(text(`${overkill.count} 件のやりすぎ兆候があります。`));
  for (const item of overkill.items ?? []) {
    box.appendChild(
      h('div', {}, [
        text(
          `${item.ts ?? ''} ${item.project_id ?? ''} / ${item.role} / ${item.kind} = ${item.value}`,
        ),
      ]),
    );
  }
  section.appendChild(box);
  return section;
}

function renderBlame(breakdown) {
  const b = breakdown ?? {};
  return h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '原因切り分け' }),
    h('div', { className: 'metric-row summary-block' }, [
      metric('agent', String(b.agent ?? 0)),
      metric('pl_brief', String(b.pl_brief ?? 0)),
      metric('env', String(b.env ?? 0)),
    ]),
  ]);
}

function renderTopIssues(issues) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '未対策問題 TOP3' }),
  ]);
  const list = Array.isArray(issues) ? issues : [];
  if (list.length === 0) {
    section.appendChild(h('p', { className: 'empty', textContent: '未対策問題はありません。' }));
    return section;
  }
  const stack = h('div', { className: 'stack' });
  for (const issue of list) {
    stack.appendChild(
      h('div', { className: 'issue-item' }, [
        h('div', {}, [
          h('strong', { textContent: issue.lesson_id ?? issue.tag ?? '(unknown)' }),
          text(` · ${issue.tag ?? ''} · count=${issue.count ?? 0}`),
        ]),
        h('div', { className: 'meta' }, [
          text(`案件: ${(issue.projects ?? []).join(', ') || '—'}`),
        ]),
        issue.note ? h('div', {}, [text(issue.note)]) : null,
      ]),
    );
  }
  section.appendChild(stack);
  return section;
}

function renderApprovalPane(data) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '承認待ち改善案' }),
    h('p', {
      className: 'section-note',
      textContent: '左で候補を選び、右で詳細・文面 diff プレビュー・1-in 1-out 承認を行います。',
    }),
  ]);
  const queue = flattenApprovalQueue(data.approval_queue);
  if (queue.length === 0) {
    section.appendChild(h('p', { className: 'empty', textContent: '承認待ちの改善案はありません。' }));
    return section;
  }

  const selected =
    queue.find((p) => p.id === state.selectedProposalId) ?? queue[0];
  state.selectedProposalId = selected.id;

  const left = h('div', { className: 'list-pane stack', role: 'listbox', 'aria-label': '承認待ち候補' });
  for (const item of queue) {
    const btn = h(
      'button',
      {
        type: 'button',
        className: `list-item${item.id === selected.id ? ' is-selected' : ''}`,
        role: 'option',
        'aria-selected': item.id === selected.id ? 'true' : 'false',
      },
      [
        h('div', { className: 'badge-row' }, [
          h('span', { className: `badge kind-${item.kind}` }, [
            text(KIND_LABELS[item.kind] ?? item.kind),
          ]),
          item.transfer_badge
            ? h('span', { className: 'badge', textContent: item.transfer_badge })
            : null,
          item.placement
            ? h('span', { className: 'badge', textContent: item.placement })
            : null,
        ]),
        h('div', {}, [text(item.expected_effect ?? item.id)]),
        h('div', { className: 'meta' }, [text(item.ignore_risk ?? '')]),
      ],
    );
    btn.addEventListener('click', () => {
      state.selectedProposalId = item.id;
      state.preview = null;
      state.previewError = null;
      state.applyError = null;
      state.applyNotice = null;
      state.oiooDraft = null;
      renderAll();
    });
    left.appendChild(btn);
  }

  const right = h('div', { className: 'detail-pane' }, [renderProposalDetail(selected, data)]);
  section.appendChild(h('div', { className: 'two-pane' }, [left, right]));
  return section;
}

function renderProposalDetail(proposal, data) {
  const wrap = h('div', { className: 'stack' });
  wrap.appendChild(h('h3', { textContent: proposal.id }));
  wrap.appendChild(
    h('div', { className: 'badge-row' }, [
      h('span', { className: `badge kind-${proposal.kind}` }, [
        text(KIND_LABELS[proposal.kind] ?? proposal.kind),
      ]),
      proposal.placement
        ? h('span', { className: 'badge', textContent: proposal.placement })
        : null,
      proposal.transfer_badge
        ? h('span', { className: 'badge', textContent: proposal.transfer_badge })
        : null,
    ]),
  );
  wrap.appendChild(h('p', {}, [text(proposal.expected_effect ?? '')]));
  wrap.appendChild(h('p', { className: 'muted' }, [text(proposal.ignore_risk ?? '')]));

  wrap.appendChild(renderLiftBars(proposal));

  const compare = h('details', { className: 'side-compare' }, [
    h('summary', { textContent: '副作用・左右差分比較' }),
    h('div', { className: 'compare-cols' }, [
      h('div', {}, [
        h('strong', { textContent: '期待効果' }),
        h('p', {}, [text(proposal.expected_effect ?? '—')]),
      ]),
      h('div', {}, [
        h('strong', { textContent: '放置リスク' }),
        h('p', {}, [text(proposal.ignore_risk ?? '—')]),
      ]),
    ]),
  ]);
  if (proposal.before_after) {
    compare.appendChild(
      h('div', { className: 'compare-cols' }, [
        h('div', {}, [
          text(`base_score: ${proposal.before_after.base_score ?? '—'}`),
        ]),
        h('div', {}, [
          text(`with_rule_score: ${proposal.before_after.with_rule_score ?? '—'}`),
        ]),
      ]),
    );
  }
  wrap.appendChild(compare);

  const previewBtn = h('button', {
    type: 'button',
    className: 'btn',
    textContent: '文面 diff をプレビュー',
  });
  previewBtn.addEventListener('click', () => onPreview(proposal.id));
  wrap.appendChild(h('div', { className: 'btn-row' }, [previewBtn]));

  if (state.previewError) {
    wrap.appendChild(h('p', { className: 'form-error' }, [text(state.previewError)]));
  }
  if (state.preview && state.preview.proposal_id === proposal.id) {
    wrap.appendChild(renderPreviewBlock(state.preview, proposal, data));
  }
  if (state.applyError) {
    wrap.appendChild(h('p', { className: 'form-error' }, [text(state.applyError)]));
  }
  if (state.applyNotice) {
    wrap.appendChild(h('p', { className: 'form-success' }, [text(state.applyNotice)]));
  }
  return wrap;
}

function renderLiftBars(proposal) {
  const ba = proposal.before_after;
  const liftLabel = formatLiftPt(proposal.lift_pt);
  if (!ba) {
    return h('div', { className: 'lift-bar' }, [
      h('span', { className: 'muted', textContent: '素モデル比較データなし' }),
      liftLabel ? h('span', { className: 'lift-value', textContent: liftLabel }) : null,
    ]);
  }
  const base = typeof ba.base_score === 'number' && Number.isFinite(ba.base_score) ? ba.base_score : 0;
  const withRule =
    typeof ba.with_rule_score === 'number' && Number.isFinite(ba.with_rule_score)
      ? ba.with_rule_score
      : 0;
  const max = Math.max(100, base, withRule, 1);
  const basePct = liftBarPercent(base, max);
  const withPct = liftBarPercent(withRule, max);
  return h('div', { className: 'lift-bar' }, [
    h('div', { textContent: '素モデル比較' }),
    h('div', { className: 'lift-track' }, [
      h('div', {}, [
        h('div', { className: 'muted', textContent: `base ${base}` }),
        h('div', { className: 'lift-fill' }, [
          h('i', { style: `width:${basePct}%` }),
        ]),
      ]),
      h('div', { className: 'lift-value', textContent: liftLabel || '+0pt' }),
      h('div', {}, [
        h('div', { className: 'muted', textContent: `with ${withRule}` }),
        h('div', { className: 'lift-fill with' }, [
          h('i', { style: `width:${withPct}%` }),
        ]),
      ]),
    ]),
  ]);
}

function renderPreviewBlock(preview, proposal, data) {
  const box = h('div', { className: 'stack' });
  box.appendChild(
    h('p', {}, [
      text(
        `文字数: ${preview.current_chars} → ${preview.projected_chars} / limit ${preview.limit}` +
          (preview.needs_one_in_one_out ? '（1-in 1-out が必要）' : ''),
      ),
    ]),
  );
  box.appendChild(renderDiff(preview.diff ?? ''));

  if (preview.needs_one_in_one_out) {
    box.appendChild(renderOneInOneOutForm(proposal, data));
  } else {
    const applyBtn = h('button', {
      type: 'button',
      className: 'btn primary',
      textContent: '承認して適用',
    });
    applyBtn.addEventListener('click', () => onApply(proposal.id, null));
    box.appendChild(h('div', { className: 'btn-row' }, [applyBtn]));
  }
  return box;
}

function renderDiff(diffText) {
  const pre = h('div', { className: 'diff-box', 'aria-label': 'unified diff' });
  const lines = String(diffText ?? '').split('\n');
  for (const line of lines) {
    const kind = classifyDiffLine(line);
    pre.appendChild(h('div', { className: `diff-line ${kind}` }, [text(line || ' ')]));
  }
  return pre;
}

function renderOneInOneOutForm(proposal, data) {
  const form = h('div', { className: 'gate-form' });
  form.appendChild(
    h('p', {
      textContent:
        '書き戻し後の文字数が上限を超えます。1-in 1-out 対策（delete / compress / relocate）を指定してください。',
    }),
  );

  const draft = state.oiooDraft;
  const actionSelect = h('select', { id: 'oioo-action', 'aria-label': '1-in 1-out action' }, [
    h('option', { value: 'delete', textContent: 'delete（削除）' }),
    h('option', { value: 'compress', textContent: 'compress（圧縮）' }),
    h('option', { value: 'relocate', textContent: 'relocate（移動）' }),
  ]);
  if (draft?.action) actionSelect.value = draft.action;

  const ruleSelect = h('select', { id: 'oioo-rule', 'aria-label': '対象ルール' });
  const ruleIds = collectOneInOneOutRuleIds(data, proposal.target_rule_id);
  for (const id of ruleIds) {
    ruleSelect.appendChild(h('option', { value: id, textContent: id }));
  }
  if (ruleSelect.options.length === 0) {
    ruleSelect.appendChild(h('option', { value: '', textContent: '(ルールなし)' }));
  } else if (draft?.rule_id && [...ruleSelect.options].some((o) => o.value === draft.rule_id)) {
    ruleSelect.value = draft.rule_id;
  }

  const compressInput = h('textarea', {
    id: 'oioo-text',
    rows: '3',
    placeholder: 'compress のとき圧縮後テキスト',
  });
  if (draft?.text) compressInput.value = draft.text;

  form.appendChild(
    h('div', { className: 'field-row' }, [
      h('label', {}, [text('action'), actionSelect]),
      h('label', {}, [text('rule_id'), ruleSelect]),
      h('label', {}, [text('compressed text（compress 時）'), compressInput]),
    ]),
  );

  const applyBtn = h('button', {
    type: 'button',
    className: 'btn primary',
    textContent: '1-in 1-out を付けて適用',
  });
  applyBtn.addEventListener('click', () => {
    const action = actionSelect.value;
    const rule_id = ruleSelect.value;
    const one = { action, rule_id };
    if (action === 'compress') {
      one.text = compressInput.value;
    }
    // 400 時にフォームを消さないよう下書きを保持してから適用する
    state.oiooDraft = {
      action,
      rule_id,
      text: compressInput.value ?? '',
    };
    onApply(proposal.id, one);
  });
  form.appendChild(h('div', { className: 'btn-row' }, [applyBtn]));
  return form;
}

async function onPreview(proposalId) {
  state.previewError = null;
  state.applyError = null;
  state.applyNotice = null;
  const result = await previewProposal(proposalId, { mode: state.mode });
  if (!result.ok) {
    state.preview = null;
    state.previewError = result.error.message;
  } else {
    state.preview = result.data;
  }
  renderAll();
}

async function onApply(proposalId, oneInOneOut) {
  state.applyError = null;
  state.applyNotice = null;
  const body = { mode: state.mode };
  if (oneInOneOut) body.one_in_one_out = oneInOneOut;
  const result = await applyProposal(proposalId, body);
  if (!result.ok) {
    state.applyError = result.error.message;
    // 1-in 1-out 入力中の値は state.oiooDraft に残し、フォームを空に戻さない
    renderAll();
    return;
  }
  state.oiooDraft = null;
  const data = result.data;
  const notice = data.dry_run
    ? `デモモード: ドライラン適用しました（projected ${data.projected_chars} / limit ${data.limit}）。実ファイルは変更していません。`
    : `実ファイルモード: 更新完了（projected ${data.projected_chars} / limit ${data.limit}）。`;
  state.applyNotice = notice;
  state.preview = null;
  showBanner(notice, false);
  await reloadDashboard({ preserveBanner: true });
}

function renderScorecard(card) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '前回改善の事後成績表' }),
  ]);
  if (!card) {
    section.appendChild(h('p', { className: 'empty', textContent: '前回改善の記録はまだありません。' }));
    return section;
  }
  const block = h('div', { className: 'summary-block stack' });
  block.appendChild(
    h('div', {}, [
      text(
        `${card.action ?? ''} ${card.rule_id ?? ''} · ${card.ts ?? ''} · ${card.project_id ?? ''}`,
      ),
    ]),
  );
  if (card.note) block.appendChild(h('p', {}, [text(card.note)]));
  if (card.char_delta != null) {
    block.appendChild(h('p', { className: 'muted' }, [text(`char_delta: ${card.char_delta}`)]));
  }
  const before = card.before;
  const after = card.after;
  block.appendChild(
    h('div', { className: 'grid-2' }, [
      h('div', {}, [
        h('strong', { textContent: 'before' }),
        h('p', {}, [
          text(
            before
              ? `work ${before.work_pass_rate} / hidden ${before.hidden_pass_rate} / base ${before.base_pass_rate}`
              : '—',
          ),
        ]),
      ]),
      h('div', {}, [
        h('strong', { textContent: 'after' }),
        h('p', {}, [
          text(
            after
              ? `work ${after.work_pass_rate} / hidden ${after.hidden_pass_rate} / base ${after.base_pass_rate}`
              : '—',
          ),
        ]),
      ]),
    ]),
  );
  section.appendChild(block);
  return section;
}

/* ---------- Tab 2: 3役の通信簿 ---------- */

function renderRoles(root, data) {
  clear(root);
  const report = data.roles ?? {};
  const roles = report.roles ?? {};
  root.appendChild(
    h('section', { className: 'section' }, [
      h('h2', { className: 'section-title', textContent: '3役の通信簿' }),
      h('p', {
        className: 'section-note',
        textContent: `rubric_version: ${report.rubric_version ?? '—'}（各軸 25 点、計 100 点）`,
      }),
    ]),
  );

  const table = h('table', { className: 'data' });
  const thead = h('thead', {}, [
    h('tr', {}, [
      h('th', { textContent: '役' }),
      h('th', { textContent: '合計' }),
      h('th', { textContent: '軸1' }),
      h('th', { textContent: '軸2' }),
      h('th', { textContent: '軸3' }),
      h('th', { textContent: '軸4' }),
    ]),
  ]);
  const tbody = h('tbody');
  for (const role of ['implementer', 'reviewer', 'verifier']) {
    const row = roles[role];
    if (!row) continue;
    const axes = row.axes ?? [];
    const tr = h('tr', {
      'data-role': role,
      className: state.selectedRole === role ? 'is-selected' : '',
    });
    tr.appendChild(h('td', { textContent: ROLE_LABELS[role] ?? role }));
    tr.appendChild(h('td', { className: 'score-cell', textContent: String(row.total ?? 0) }));
    for (let i = 0; i < 4; i += 1) {
      const axis = axes[i];
      if (!axis) {
        tr.appendChild(h('td', { textContent: '—' }));
        continue;
      }
      const sev = axis.severity || severityForScore(axis.score);
      tr.appendChild(
        h('td', { className: `score-cell ${sev}` }, [
          text(`${axis.label}: ${axis.score}`),
        ]),
      );
    }
    tr.addEventListener('click', () => {
      state.selectedRole = role;
      renderAll();
    });
    tbody.appendChild(tr);
  }
  table.appendChild(thead);
  table.appendChild(tbody);
  root.appendChild(h('div', { className: 'table-wrap' }, [table]));

  const roleTabs = h('div', { className: 'role-tabs' });
  for (const role of ['implementer', 'reviewer', 'verifier']) {
    const btn = h('button', {
      type: 'button',
      className: `tab-btn${state.selectedRole === role ? ' is-active' : ''}`,
      textContent: ROLE_LABELS[role] ?? role,
    });
    btn.addEventListener('click', () => {
      state.selectedRole = role;
      renderAll();
    });
    roleTabs.appendChild(btn);
  }
  root.appendChild(roleTabs);

  const selected = roles[state.selectedRole];
  const detail = h('div', { className: 'detail-block stack' });
  if (!selected) {
    detail.appendChild(h('p', { className: 'empty', textContent: '役割データがありません。' }));
  } else {
    detail.appendChild(
      h('h3', {
        textContent: `${ROLE_LABELS[state.selectedRole] ?? state.selectedRole}（合計 ${selected.total}/${selected.max}）`,
      }),
    );
    for (const axis of selected.axes ?? []) {
      const sev = axis.severity || severityForScore(axis.score);
      detail.appendChild(
        h('div', {}, [
          h('div', { className: `score-cell ${sev}` }, [
            text(`${axis.label}: ${axis.score}/${axis.max} [${sev}]`),
          ]),
          h('div', { className: 'muted' }, [text(axis.formula ?? '')]),
          h('div', { className: 'muted' }, [
            text(`根拠: ${JSON.stringify(axis.evidence ?? {})}`),
          ]),
        ]),
      );
    }
  }
  root.appendChild(detail);

  root.appendChild(renderExcluded(report.excluded_logs));
}

function renderExcluded(logs) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '冤罪除外ログ' }),
    h('p', {
      className: 'section-note',
      textContent: 'blame=pl_brief / blame=env で減点から除外されたログ',
    }),
  ]);
  const list = Array.isArray(logs) ? logs : [];
  if (list.length === 0) {
    section.appendChild(
      h('p', { className: 'empty', textContent: '冤罪除外ログはありません。' }),
    );
    return section;
  }
  const stack = h('div', { className: 'stack' });
  for (const log of list) {
    stack.appendChild(
      h('div', { className: 'issue-item' }, [
        h('div', {}, [
          text(
            `${log.ts ?? ''} · ${log.project_id ?? ''} · role=${log.role ?? '—'} · blame=${log.blame ?? '—'}`,
          ),
        ]),
        log.reason ? h('div', {}, [text(log.reason)]) : null,
        log.evidence_ref
          ? h('div', { className: 'meta' }, [text(`evidence: ${log.evidence_ref}`)])
          : null,
      ]),
    );
  }
  section.appendChild(stack);
  return section;
}

/* ---------- Tab 3: 推移と素モデル比較 ---------- */

function renderHistory(root, data) {
  clear(root);
  const history = data.history ?? {};
  const series = Array.isArray(history.series) ? history.series : [];

  root.appendChild(
    h('section', { className: 'section' }, [
      h('h2', { className: 'section-title', textContent: '推移と素モデル比較' }),
      h('p', {
        className: 'section-note',
        textContent: '実案件・隠しテスト・素モデルの3系列。破線は model_updated。点または Wave 行をクリックでトレース表示。',
      }),
    ]),
  );

  if (series.length === 0) {
    root.appendChild(h('p', { className: 'empty', textContent: '推移データがありません。' }));
  } else {
    root.appendChild(renderChart(series));
    root.appendChild(renderWaveList(series));
    if (state.selectedWaveIndex != null && series[state.selectedWaveIndex]) {
      root.appendChild(renderTracePanel(series[state.selectedWaveIndex]));
    }
  }

  root.appendChild(renderBenchmarks(history.benchmarks));
}

function renderChart(series) {
  const width = 640;
  const height = 260;
  const padding = 44;
  const work = seriesToSvgCoords(series, 'work_pass_rate', { width, height, padding });
  const hidden = seriesToSvgCoords(series, 'hidden_pass_rate', { width, height, padding });
  const base = seriesToSvgCoords(series, 'base_pass_rate', { width, height, padding });
  const markers = modelUpdateMarkerXs(series, { width, padding });

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'chart-svg',
    role: 'img',
    'aria-label': '合格率推移グラフ',
  });

  const axisX = svgEl('line', {
    x1: String(padding),
    y1: String(height - padding),
    x2: String(width - padding),
    y2: String(height - padding),
    stroke: 'rgba(21,32,43,0.35)',
  });
  svg.appendChild(axisX);
  const axisY = svgEl('line', {
    x1: String(padding),
    y1: String(padding),
    x2: String(padding),
    y2: String(height - padding),
    stroke: 'rgba(21,32,43,0.35)',
  });
  svg.appendChild(axisY);

  for (const tick of percentTickValues()) {
    const y = padding + (height - padding * 2) * (1 - tick / 100);
    svg.appendChild(
      svgEl('line', {
        x1: String(padding),
        x2: String(width - padding),
        y1: String(y),
        y2: String(y),
        stroke: 'rgba(21,32,43,0.08)',
      }),
    );
    const tickLabel = svgEl('text', {
      x: String(padding - 6),
      y: String(y + 3),
      'text-anchor': 'end',
      fill: '#4a5a67',
      'font-size': '10',
      textContent: `${tick}%`,
    });
    svg.appendChild(tickLabel);
  }

  const yAxisLabel = svgEl('text', {
    x: String(14),
    y: String(height / 2),
    fill: '#4a5a67',
    'font-size': '11',
    'text-anchor': 'middle',
    transform: `rotate(-90 14 ${height / 2})`,
    textContent: '合格率 (%)',
  });
  svg.appendChild(yAxisLabel);

  for (const m of markers) {
    svg.appendChild(
      svgEl('line', {
        x1: String(m.x),
        x2: String(m.x),
        y1: String(padding),
        y2: String(height - padding),
        stroke: 'rgba(138,90,0,0.7)',
        'stroke-dasharray': '4 3',
      }),
    );
    svg.appendChild(
      svgEl('text', {
        x: String(m.x + 4),
        y: String(padding + 10),
        fill: '#8a5a00',
        'font-size': '10',
        textContent: series[m.index]?.model_version ?? 'update',
      }),
    );
  }

  function addPolyline(points, color) {
    if (!points) return;
    svg.appendChild(
      svgEl('polyline', {
        fill: 'none',
        stroke: color,
        'stroke-width': '2',
        points,
      }),
    );
  }
  addPolyline(work.points, '#0b6e4f');
  addPolyline(hidden.points, '#3a6280');
  addPolyline(base.points, '#8a5a00');

  for (const c of work.coords) {
    const circle = svgEl('circle', {
      cx: String(c.x),
      cy: String(c.y),
      r: '4',
      fill: '#0b6e4f',
      class: 'point',
    });
    circle.addEventListener('click', () => {
      state.selectedWaveIndex = c.index;
      renderAll();
    });
    svg.appendChild(circle);
    const xLabel = historyAxisLabel(series[c.index]);
    if (xLabel) {
      svg.appendChild(
        svgEl('text', {
          x: String(c.x),
          y: String(height - padding + 14),
          'text-anchor': 'middle',
          fill: '#4a5a67',
          'font-size': '9',
          textContent: xLabel,
        }),
      );
    }
  }

  const wrap = h('div', { className: 'chart-wrap' }, [
    h('div', { className: 'chart-legend' }, [
      h('span', {}, [h('i', { className: 'swatch work' }), text('実案件 work_pass_rate')]),
      h('span', {}, [h('i', { className: 'swatch hidden' }), text('隠しテスト hidden_pass_rate')]),
      h('span', {}, [h('i', { className: 'swatch base' }), text('素モデル base_pass_rate')]),
    ]),
  ]);
  wrap.appendChild(svg);
  return wrap;
}

function renderWaveList(series) {
  const table = h('table', { className: 'data' });
  table.appendChild(
    h('thead', {}, [
      h('tr', {}, [
        h('th', { textContent: 'ts' }),
        h('th', { textContent: 'project' }),
        h('th', { textContent: 'work' }),
        h('th', { textContent: 'hidden' }),
        h('th', { textContent: 'base' }),
        h('th', { textContent: 'model' }),
      ]),
    ]),
  );
  const tbody = h('tbody');
  series.forEach((row, index) => {
    const tr = h('tr', {
      className: state.selectedWaveIndex === index ? 'is-selected' : '',
    });
    tr.appendChild(h('td', { textContent: row.ts ?? '' }));
    tr.appendChild(h('td', { textContent: row.project_id ?? '' }));
    tr.appendChild(h('td', { textContent: String(row.work_pass_rate ?? '') }));
    tr.appendChild(h('td', { textContent: String(row.hidden_pass_rate ?? '') }));
    tr.appendChild(h('td', { textContent: String(row.base_pass_rate ?? '') }));
    tr.appendChild(
      h('td', {
        textContent: `${row.model_version ?? ''}${row.model_updated ? ' ★' : ''}`,
      }),
    );
    tr.addEventListener('click', () => {
      state.selectedWaveIndex = index;
      renderAll();
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return h('div', { className: 'table-wrap wave-list' }, [table]);
}

function renderTracePanel(point) {
  return h('div', { className: 'detail-block' }, [
    h('h3', { textContent: '個別失敗トレース' }),
    h('p', { className: 'muted' }, [
      text(`${point.ts ?? ''} · ${point.project_id ?? ''} · ${point.wave_id ?? ''}`),
    ]),
    h('p', {}, [text(point.trace_sample ?? '（trace_sample なし）')]),
  ]);
}

function renderBenchmarks(benchmarks) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: 'ベンチマーク比較' }),
  ]);
  const list = Array.isArray(benchmarks) ? benchmarks : [];
  if (list.length === 0) {
    section.appendChild(h('p', { className: 'empty', textContent: 'ベンチマークはありません。' }));
    return section;
  }
  const table = h('table', { className: 'data' });
  table.appendChild(
    h('thead', {}, [
      h('tr', {}, [
        h('th', { textContent: 'run_id' }),
        h('th', { textContent: 'project' }),
        h('th', { textContent: 'n' }),
        h('th', { textContent: 'pass_before' }),
        h('th', { textContent: 'pass_after' }),
        h('th', { textContent: 'model' }),
      ]),
    ]),
  );
  const tbody = h('tbody');
  for (const b of list) {
    tbody.appendChild(
      h('tr', {}, [
        h('td', { textContent: b.run_id ?? '' }),
        h('td', { textContent: b.project_id ?? b.repo_name ?? b.repo ?? '' }),
        h('td', { textContent: String(b.n ?? '') }),
        h('td', { textContent: String(b.pass_before ?? '') }),
        h('td', { textContent: String(b.pass_after ?? '') }),
        h('td', { textContent: b.model_version ?? '' }),
      ]),
    );
  }
  table.appendChild(tbody);
  section.appendChild(h('div', { className: 'table-wrap' }, [table]));
  return section;
}

/* ---------- Tab: 条件比較 ---------- */

const CMP_SERIES_COLORS = ['#0b6e4f', '#3a6280', '#8a5a00', '#6b4c7a'];

function resolveComparisonGroup(groups) {
  const list = Array.isArray(groups) ? groups : [];
  if (list.length === 0) return null;
  const preferred = state.selectedBenchmarkId;
  const found = list.find((g) => g?.benchmark_id === preferred);
  return found ?? list[0];
}

function renderReportRubricSelector(comparison) {
  const available = normalizeAvailableReportRubrics(comparison?.available_report_rubrics);
  const activeId = resolveActiveReportRubricId(comparison, state.reportRubric);
  const wrap = h('div', { className: 'comparison-rubric-control' });

  if (available.length === 0) {
    wrap.appendChild(
      h('div', {
        className: 'muted',
        textContent: '報告評価ルール版: 未計測（利用可能な版がありません）',
      }),
    );
    return wrap;
  }

  const select = h('select', {
    id: 'report-rubric-select',
    'aria-label': '報告評価ルール版',
  });
  for (const rubric of available) {
    select.appendChild(
      h('option', {
        value: rubric.id,
        textContent: rubric.label,
        selected: rubric.id === activeId,
      }),
    );
  }
  select.addEventListener('change', () => {
    const next = select.value || null;
    if (next === state.reportRubric) return;
    state.reportRubric = next;
    reloadDashboard();
  });

  const selected = available.find((r) => r.id === activeId) ?? available[0];
  const hint = formatReportRubricHint(selected);

  wrap.appendChild(
    h('label', { className: 'control' }, [
      h('span', { className: 'control-label', textContent: '報告評価ルール版' }),
      select,
    ]),
  );
  if (hint) {
    wrap.appendChild(
      h('p', {
        className: 'muted comparison-rubric-hint',
        id: 'report-rubric-hint',
        textContent: hint,
      }),
    );
  }
  return wrap;
}

function renderComparison(root, data) {
  clear(root);
  const comparison = data.condition_comparison ?? {};
  const groups = Array.isArray(comparison.groups) ? comparison.groups : [];
  state.reportRubric = resolveActiveReportRubricId(comparison, state.reportRubric);

  root.appendChild(
    h('section', { className: 'section' }, [
      h('h2', { className: 'section-title', textContent: '条件比較' }),
      h('p', {
        className: 'section-note',
        textContent:
          '同一題材の複数条件を 6 軸で横並び比較します。未計測は 0 埋めせず「未計測」と表示します。報告評価ルール版を切り替えると、再実験なしで報告品質が再評価されます。',
      }),
    ]),
  );

  if (groups.length === 0) {
    root.appendChild(
      h('p', {
        className: 'empty',
        textContent:
          '条件比較データがありません。scripts/log-run.mjs で event_type=condition_run を追記すると、ここに表示されます。',
      }),
    );
    root.appendChild(renderReportRubricSelector(comparison));
    return;
  }

  const group = resolveComparisonGroup(groups);
  state.selectedBenchmarkId = group?.benchmark_id ?? null;

  const toolbar = h('div', { className: 'comparison-toolbar' });
  if (groups.length > 1) {
    const select = h('select', {
      id: 'benchmark-select',
      'aria-label': 'ベンチマーク',
    });
    for (const g of groups) {
      const id = g?.benchmark_id ?? '';
      select.appendChild(
        h('option', {
          value: id,
          textContent: id,
          selected: id === state.selectedBenchmarkId,
        }),
      );
    }
    select.addEventListener('change', () => {
      state.selectedBenchmarkId = select.value || null;
      renderAll();
    });
    toolbar.appendChild(
      h('label', { className: 'control' }, [
        h('span', { className: 'control-label', textContent: 'ベンチマーク' }),
        select,
      ]),
    );
  } else {
    toolbar.appendChild(
      h('div', { className: 'muted', textContent: `ベンチマーク: ${group.benchmark_id ?? ''}` }),
    );
  }
  toolbar.appendChild(
    h('span', {
      className: 'badge comparison-baseline-badge',
      textContent: `ベースライン: ${baselineBadgeText(group.baseline_condition_id)}`,
    }),
  );
  toolbar.appendChild(renderReportRubricSelector(comparison));
  root.appendChild(toolbar);

  const conditions = Array.isArray(group.conditions) ? group.conditions : [];
  if (conditions.length === 0) {
    root.appendChild(
      h('p', {
        className: 'empty',
        textContent:
          'このベンチマークに条件がありません。scripts/log-run.mjs で condition_run を追記してください。',
      }),
    );
    return;
  }

  root.appendChild(renderComparisonCharts(conditions));
  root.appendChild(renderComparisonTable(conditions));
}

function renderComparisonCharts(conditions) {
  const section = h('section', { className: 'section' }, [
    h('h3', { className: 'section-title', textContent: '定量比較グラフ' }),
  ]);
  const grid = h('div', { className: 'comparison-charts' });

  grid.appendChild(
    renderGroupedBarPanel({
      title: '品質＆テスト信頼度',
      yAxisLabel: '%',
      tickFormatter: (v) => `${Math.round(v)}%`,
      ticks: percentTickValues(),
      yMax: yMaxPercent(),
      series: [
        { key: 'pass_rate', label: '合格率', color: CMP_SERIES_COLORS[0] },
        { key: 'diff_branch_coverage', label: '変更差分分岐カバレッジ', color: CMP_SERIES_COLORS[1] },
        { key: 'diff_mutation_score', label: '変更差分変異スコア', color: CMP_SERIES_COLORS[2] },
      ],
      groups: conditions.map((c) => ({
        id: c.condition_id ?? '',
        values: [
          c.quality?.pass_rate,
          c.quality?.diff_branch_coverage,
          c.quality?.diff_mutation_score,
        ],
      })),
      showBaseline: false,
    }),
  );

  const durationRatios = conditions.map((c) => c.cost?.ratio_vs_base?.duration);
  const tokenRatios = conditions.map((c) => c.cost?.ratio_vs_base?.tokens);
  const costYMax = yMaxForValues([...durationRatios, ...tokenRatios, 1], { fallback: 1 });
  grid.appendChild(
    renderGroupedBarPanel({
      title: 'コスト倍率（素モデル比）',
      yAxisLabel: '素モデル比 (x)',
      tickFormatter: (v) => `${Math.round(v * 100) / 100}x`,
      ticks: linearTickValues(costYMax),
      yMax: costYMax,
      series: [
        { key: 'duration', label: '所要時間倍率', color: CMP_SERIES_COLORS[0] },
        { key: 'tokens', label: 'トークン倍率', color: CMP_SERIES_COLORS[1] },
      ],
      groups: conditions.map((c) => ({
        id: c.condition_id ?? '',
        values: [c.cost?.ratio_vs_base?.duration, c.cost?.ratio_vs_base?.tokens],
      })),
      showBaseline: true,
    }),
  );

  const hygieneValues = conditions.flatMap((c) => [
    c.hygiene?.unwanted_files_count,
    c.hygiene?.warning_count,
    c.hygiene?.compaction_count,
    c.treatment?.unfired_count,
  ]);
  const hygieneYMax = yMaxForValues(hygieneValues, { fallback: 1 });
  grid.appendChild(
    renderGroupedBarPanel({
      title: '衛生＆処置',
      yAxisLabel: '件数',
      tickFormatter: (v) => String(Math.round(v * 10) / 10),
      ticks: linearTickValues(hygieneYMax),
      yMax: hygieneYMax,
      series: [
        { key: 'unwanted', label: '不要ファイル混入数', color: CMP_SERIES_COLORS[0] },
        { key: 'warnings', label: '警告数', color: CMP_SERIES_COLORS[1] },
        { key: 'compaction', label: '自動コンパクション', color: CMP_SERIES_COLORS[2] },
        { key: 'unfired', label: '未発火スキル/役数', color: CMP_SERIES_COLORS[3] },
      ],
      groups: conditions.map((c) => ({
        id: c.condition_id ?? '',
        values: [
          c.hygiene?.unwanted_files_count,
          c.hygiene?.warning_count,
          c.hygiene?.compaction_count,
          c.treatment?.unfired_count,
        ],
      })),
      showBaseline: false,
    }),
  );

  const panelDSeries = reportQualityPanelDSeries(REPORT_PANEL_D_SERIES_COLORS);
  grid.appendChild(
    renderGroupedBarPanel({
      title: '報告の正確性・可観測性',
      yAxisLabel: '%',
      tickFormatter: (v) => `${Math.round(v)}%`,
      ticks: percentTickValues(),
      yMax: yMaxPercent(),
      series: panelDSeries,
      groups: reportQualityPanelDGroups(conditions),
      showBaseline: false,
    }),
  );

  section.appendChild(grid);
  return section;
}

function renderGroupedBarPanel({
  title,
  yAxisLabel,
  tickFormatter,
  ticks,
  yMax,
  series,
  groups,
  showBaseline,
}) {
  const width = 360;
  const height = 265;
  const layout = layoutGroupedBars(groups, {
    width,
    height,
    yMax,
    seriesCount: series.length,
    padding: { ...COMPARISON_CHART_PADDING },
  });
  const hasUnmeasured = layout.bars.some((b) => !b.measured);
  const marker = unmeasuredBarMarker();
  const maxChars = maxCharsForGroupWidth(layout.groupWidth, { fontSize: 8 });

  const legendChildren = series.map((s) =>
    h('span', {}, [
      h('i', { className: 'swatch', style: legendSwatchStyle(s.color) }),
      text(s.label),
    ]),
  );
  if (hasUnmeasured) {
    legendChildren.push(
      h('span', { className: 'muted' }, [text(`破線枠（${marker.mark}）＝${UNMEASURED_LABEL}`)]),
    );
  }

  const panel = h('div', { className: 'comparison-chart-panel' }, [
    h('h4', { className: 'comparison-chart-title', textContent: title }),
    h('div', { className: 'chart-legend' }, legendChildren),
  ]);

  const svg = svgEl('svg', {
    viewBox: `0 0 ${layout.width} ${layout.height}`,
    class: 'chart-svg comparison-bar-svg',
    role: 'img',
    'aria-label': title,
  });

  function labeledGroup(titleText, ...children) {
    const g = svgEl('g');
    if (titleText) g.appendChild(svgEl('title', { textContent: String(titleText) }));
    for (const child of children) {
      if (child) g.appendChild(child);
    }
    return g;
  }

  svg.appendChild(
    svgEl('line', {
      x1: String(layout.plot.x),
      y1: String(layout.plot.y + layout.plot.height),
      x2: String(layout.plot.x + layout.plot.width),
      y2: String(layout.plot.y + layout.plot.height),
      stroke: 'rgba(21,32,43,0.35)',
    }),
  );
  svg.appendChild(
    svgEl('line', {
      x1: String(layout.plot.x),
      y1: String(layout.plot.y),
      x2: String(layout.plot.x),
      y2: String(layout.plot.y + layout.plot.height),
      stroke: 'rgba(21,32,43,0.35)',
    }),
  );

  for (const tick of ticks) {
    const y =
      layout.plot.y + layout.plot.height - (layout.yMax > 0 ? (tick / layout.yMax) * layout.plot.height : 0);
    svg.appendChild(
      svgEl('line', {
        x1: String(layout.plot.x),
        x2: String(layout.plot.x + layout.plot.width),
        y1: String(y),
        y2: String(y),
        stroke: 'rgba(21,32,43,0.08)',
      }),
    );
    svg.appendChild(
      svgEl('text', {
        x: String(layout.plot.x - 6),
        y: String(y + 3),
        'text-anchor': 'end',
        fill: '#4a5a67',
        'font-size': '10',
        textContent: tickFormatter(tick),
      }),
    );
  }

  const yTitle = yAxisTitlePosition(layout);
  svg.appendChild(
    svgEl('text', {
      x: String(yTitle.x),
      y: String(yTitle.y),
      fill: '#4a5a67',
      'font-size': '11',
      'text-anchor': yTitle.textAnchor,
      textContent: yAxisLabel,
    }),
  );

  if (showBaseline && layout.baselineY != null) {
    svg.appendChild(
      svgEl('line', {
        x1: String(layout.plot.x),
        x2: String(layout.plot.x + layout.plot.width),
        y1: String(layout.baselineY),
        y2: String(layout.baselineY),
        stroke: 'rgba(155,29,46,0.75)',
        'stroke-dasharray': '5 4',
        'stroke-width': '1.5',
      }),
    );
    const baseLabel = baselineRatioLabelPosition(layout);
    if (baseLabel) {
      svg.appendChild(
        svgEl('text', {
          x: String(baseLabel.x),
          y: String(baseLabel.y),
          'text-anchor': baseLabel.textAnchor,
          fill: '#9b1d2e',
          'font-size': '10',
          textContent: '1.0x',
        }),
      );
    }
  }

  for (const bar of layout.bars) {
    const color = series[bar.seriesIndex]?.color ?? CMP_SERIES_COLORS[0];
    if (!bar.measured) {
      const rect = svgEl('rect', {
        x: String(bar.x),
        y: String(bar.y),
        width: String(bar.width),
        height: String(bar.height),
        fill: 'none',
        stroke: color,
        'stroke-dasharray': '3 2',
        'stroke-width': '1.25',
        opacity: '0.85',
      });
      // フォント幅に依存しない短線。破線枠の左右内側に必ず収める。
      const geom = unmeasuredMarkLine(bar);
      const mark = svgEl('line', {
        x1: String(geom.x1),
        x2: String(geom.x2),
        y1: String(geom.y),
        y2: String(geom.y),
        stroke: '#4a5a67',
        'stroke-width': '1.5',
      });
      svg.appendChild(labeledGroup(marker.title, rect, mark));
      continue;
    }
    svg.appendChild(
      svgEl('rect', {
        x: String(bar.x),
        y: String(bar.y),
        width: String(bar.width),
        height: String(Math.max(bar.height, 0)),
        fill: color,
      }),
    );
  }

  for (const center of layout.groupCenters) {
    const truncated = truncateAxisLabel(center.groupId, maxChars);
    const labelY = layout.height - 18;
    const label = svgEl('text', {
      x: String(center.x),
      y: String(labelY),
      'text-anchor': 'middle',
      fill: '#15202b',
      'font-size': '8',
      transform: `rotate(-32 ${center.x} ${labelY})`,
      textContent: truncated.display,
    });
    svg.appendChild(labeledGroup(truncated.full, label));
  }

  panel.appendChild(svg);
  return panel;
}

function metricLine(label, valueNode) {
  return h('div', { className: 'cmp-metric' }, [
    h('span', { className: 'cmp-metric-label', textContent: label }),
    typeof valueNode === 'string' || typeof valueNode === 'number'
      ? h('span', { className: 'cmp-metric-value', textContent: String(valueNode) })
      : valueNode,
  ]);
}

function stringList(items, emptyText = '（なし）') {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return h('span', { className: 'muted', textContent: emptyText });
  const ul = h('ul', { className: 'cmp-list' });
  for (const item of list) {
    ul.appendChild(h('li', { textContent: String(item ?? '') }));
  }
  return ul;
}

function renderQualityCell(condition) {
  const q = condition.quality ?? {};
  const wrap = h('div', { className: 'cmp-axis-cell' });
  wrap.appendChild(metricLine('F2P', formatPassedTotal(q.f2p_passed, q.f2p_total)));
  wrap.appendChild(metricLine('P2P', formatPassedTotal(q.p2p_passed, q.p2p_total)));
  wrap.appendChild(metricLine('合格率', formatPercentOrUnmeasured(q.pass_rate)));

  const failures = Array.isArray(q.failure_details) ? q.failure_details : [];
  if (failures.length > 0) {
    const details = h('details', { className: 'cmp-details' }, [
      h('summary', { textContent: `失敗詳細（${failures.length}）` }),
    ]);
    details.appendChild(stringList(failures));
    wrap.appendChild(details);
  }

  wrap.appendChild(
    metricLine('変更差分分岐カバレッジ', formatPercentOrUnmeasured(q.diff_branch_coverage)),
  );
  wrap.appendChild(
    metricLine('変更差分変異スコア', formatPercentOrUnmeasured(q.diff_mutation_score)),
  );

  const ivLabel = independentVerificationLabel(q.independent_verification);
  const ivNote =
    typeof q.independent_verification_note === 'string' && q.independent_verification_note
      ? `（${q.independent_verification_note}）`
      : '';
  wrap.appendChild(
    metricLine(
      '独立検証',
      h('span', { className: 'cmp-metric-value' }, [
        text(ivLabel),
        ivNote ? h('span', { className: 'muted', textContent: ivNote }) : null,
      ]),
    ),
  );

  wrap.appendChild(
    h('div', { className: 'cmp-metric' }, [
      h('span', { className: 'cmp-metric-label', textContent: 'テスト信頼度' }),
      h('span', {
        className: `badge ${trustTone(q.trust_level)}`,
        textContent: trustLabelText(q.trust_level, q.trust_label),
      }),
    ]),
  );

  if (needsPassRateTrustCaution(q.pass_rate, q.trust_level)) {
    wrap.appendChild(
      h('p', {
        className: 'alert-block cmp-trust-caution',
        textContent:
          '合格率は 100% ですがテスト信頼度が「要確認」です。緑テストでも保証不足の可能性があります。',
      }),
    );
  }
  return wrap;
}

function renderCostCell(condition) {
  const cost = condition.cost ?? {};
  const ratios = cost.ratio_vs_base ?? {};
  const wrap = h('div', { className: 'cmp-axis-cell' });
  wrap.appendChild(metricLine('所要時間', formatDuration(cost.duration_sec)));
  wrap.appendChild(metricLine('所要時間倍率', formatRatioOrUnmeasured(ratios.duration)));
  wrap.appendChild(metricLine('トークン数', formatTokens(cost.tokens_total)));
  wrap.appendChild(metricLine('トークン倍率', formatRatioOrUnmeasured(ratios.tokens)));
  wrap.appendChild(
    metricLine('サブエージェント起動数', formatCountOrUnmeasured(cost.subagent_count)),
  );
  wrap.appendChild(
    metricLine('サブエージェント倍率', formatRatioOrUnmeasured(ratios.subagents)),
  );
  return wrap;
}

function renderHygieneCell(condition) {
  const hy = condition.hygiene ?? {};
  const wrap = h('div', { className: 'cmp-axis-cell' });
  const unwantedCount = hy.unwanted_files_count;
  const unwantedTone =
    typeof unwantedCount === 'number' && unwantedCount > 0
      ? unwantedCount >= 2
        ? 'danger'
        : 'warning'
      : '';
  wrap.appendChild(
    h('div', { className: 'cmp-metric' }, [
      h('span', { className: 'cmp-metric-label', textContent: '不要ファイル混入数' }),
      h('span', {
        className: unwantedTone ? `badge ${unwantedTone}` : 'cmp-metric-value',
        textContent: formatCountOrUnmeasured(unwantedCount),
      }),
    ]),
  );
  if (Array.isArray(hy.unwanted_files) && hy.unwanted_files.length > 0) {
    wrap.appendChild(stringList(hy.unwanted_files));
  }

  const added = formatCountOrUnmeasured(hy.changed_lines_added);
  const deleted = formatCountOrUnmeasured(hy.changed_lines_deleted);
  wrap.appendChild(
    metricLine('変更ファイル数', formatCountOrUnmeasured(hy.changed_files_count)),
  );
  wrap.appendChild(
    metricLine(
      '変更行',
      added === UNMEASURED_LABEL && deleted === UNMEASURED_LABEL
        ? UNMEASURED_LABEL
        : `+${added === UNMEASURED_LABEL ? UNMEASURED_LABEL : added}/-${deleted === UNMEASURED_LABEL ? UNMEASURED_LABEL : deleted}`,
    ),
  );

  const warningCount = hy.warning_count;
  wrap.appendChild(
    h('div', { className: 'cmp-metric' }, [
      h('span', { className: 'cmp-metric-label', textContent: '警告件数' }),
      h('span', {
        className:
          typeof warningCount === 'number' && warningCount > 0 ? 'badge warning' : 'cmp-metric-value',
        textContent: formatCountOrUnmeasured(warningCount),
      }),
    ]),
  );
  if (Array.isArray(hy.warnings) && hy.warnings.length > 0) {
    const details = h('details', { className: 'cmp-details' }, [
      h('summary', { textContent: `警告詳細（${hy.warnings.length}）` }),
    ]);
    details.appendChild(stringList(hy.warnings));
    wrap.appendChild(details);
  }

  const compactionCount = hy.compaction_count;
  const compactionWarn =
    hy.compaction_warning === true || needsCompactionWarning(compactionCount);
  wrap.appendChild(
    h('div', { className: 'cmp-metric' }, [
      h('span', { className: 'cmp-metric-label', textContent: '自動コンパクション回数' }),
      h('span', {
        className: compactionWarn ? 'badge warning compaction-warning' : 'cmp-metric-value',
        textContent: formatCompactionCount(compactionCount),
      }),
    ]),
  );
  return wrap;
}

function renderTreatmentCell(condition) {
  const treatment = condition.treatment ?? {};
  const activations = Array.isArray(treatment.activations) ? treatment.activations : [];
  const wrap = h('div', { className: 'cmp-axis-cell' });
  if (activations.length === 0) {
    wrap.appendChild(h('p', { className: 'muted', textContent: '発火記録なし' }));
    return wrap;
  }
  const list = h('ul', { className: 'cmp-activation-list' });
  for (const act of activations) {
    const count = typeof act.count === 'number' ? act.count : 0;
    const li = h('li', { className: count === 0 ? 'is-unfired' : '' });
    const head = h('div', { className: 'cmp-activation-head' }, [
      h('span', {
        className: 'badge muted',
        textContent: act.kind === 'skill' ? 'skill' : act.kind === 'role' ? 'role' : String(act.kind ?? ''),
      }),
      h('strong', { textContent: String(act.name ?? '') }),
      h('span', { className: 'muted', textContent: `×${count}` }),
    ]);
    if (count === 0) {
      head.appendChild(h('span', { className: 'badge warning', textContent: '未発火' }));
    }
    li.appendChild(head);
    const phases = Array.isArray(act.phases) ? act.phases : [];
    if (phases.length > 0) {
      li.appendChild(
        h('div', { className: 'muted cmp-phases', textContent: `phases: ${phases.join(', ')}` }),
      );
    }
    list.appendChild(li);
  }
  wrap.appendChild(list);
  return wrap;
}

function renderDiffCell(condition) {
  const diff = condition.diff_vs_base ?? {};
  const wrap = h('div', { className: 'cmp-axis-cell' });
  wrap.appendChild(
    h('div', { className: 'cmp-metric' }, [
      h('span', { className: 'cmp-metric-label', textContent: '判定' }),
      h('span', {
        className: `badge ${verdictTone(diff.verdict)}`,
        textContent: verdictLabel(diff.verdict),
      }),
    ]),
  );
  wrap.appendChild(h('div', { className: 'cmp-metric-label', textContent: '要約' }));
  wrap.appendChild(stringList(diff.summary_points, '（要約なし）'));
  return wrap;
}

function renderReportCheckDetails(checks) {
  const list = Array.isArray(checks) ? checks : [];
  if (list.length === 0) {
    return h('p', { className: 'muted', textContent: UNMEASURED_LABEL });
  }
  const details = h('details', { className: 'cmp-details cmp-report-checks' }, [
    h('summary', { textContent: `チェック詳細（${list.length}）` }),
  ]);
  const ul = h('ul', { className: 'cmp-check-list' });
  for (const check of list) {
    const status = check?.status;
    const li = h('li', { className: 'cmp-check-item' });
    li.appendChild(
      h('div', { className: 'cmp-check-head' }, [
        h('span', {
          className: `badge ${reportCheckStatusTone(status)}`,
          textContent: reportCheckStatusLabel(status),
        }),
        h('span', {
          className: 'cmp-check-label',
          textContent: String(check?.label ?? check?.id ?? ''),
        }),
      ]),
    );
    if (typeof check?.reason === 'string' && check.reason.trim()) {
      li.appendChild(
        h('p', { className: 'muted cmp-check-reason', textContent: check.reason }),
      );
    }
    ul.appendChild(li);
  }
  details.appendChild(ul);
  return details;
}

function renderReportQualityCell(condition) {
  const rq = normalizeReportQuality(condition?.report_quality);
  const wrap = h('div', { className: 'cmp-axis-cell' });
  const unmeasured = isReportQualityUnmeasured(rq);

  wrap.appendChild(
    h('div', { className: 'cmp-metric' }, [
      h('span', { className: 'cmp-metric-label', textContent: '総合スコア' }),
      h('span', { className: 'cmp-metric-value' }, [
        text(formatReportScorePct(unmeasured ? null : rq.score_pct)),
        text(' '),
        h('span', {
          className: `badge ${reportQualityTone(unmeasured ? 'unmeasured' : rq.level)}`,
          textContent: reportQualityLevelLabel(
            unmeasured ? 'unmeasured' : rq.level,
            unmeasured ? UNMEASURED_LABEL : rq.level_label,
          ),
        }),
      ]),
    ]),
  );

  wrap.appendChild(
    metricLine(
      '通過 / 評価対象',
      unmeasured
        ? UNMEASURED_LABEL
        : formatReportPassedEvaluated(rq.passed_checks, rq.evaluated_checks),
    ),
  );

  for (const key of ['accuracy', 'decision_context', 'artifact_readability']) {
    const score = unmeasured ? null : reportCategoryScorePct(rq.categories, key);
    wrap.appendChild(
      metricLine(REPORT_CATEGORY_LABELS[key] ?? key, formatReportScorePct(score)),
    );
  }

  wrap.appendChild(
    metricLine(
      'Artifact 人間可読',
      unmeasured
        ? UNMEASURED_LABEL
        : formatArtifactReadabilityCounts(
            rq.human_readable_artifact_count,
            rq.artifact_count,
          ),
    ),
  );

  wrap.appendChild(renderReportCheckDetails(unmeasured ? [] : rq.checks));
  return wrap;
}

function renderComparisonTable(conditions) {
  const section = h('section', { className: 'section' }, [
    h('h3', { className: 'section-title', textContent: '6軸横並び比較' }),
  ]);
  const table = h('table', { className: 'data comparison-table' });
  const headRow = h('tr', {}, [h('th', { textContent: '軸' })]);
  for (const c of conditions) {
    const th = h('th', {});
    th.appendChild(h('div', { textContent: String(c.condition_id ?? '') }));
    if (c.is_baseline) {
      th.appendChild(h('span', { className: 'badge muted', textContent: 'ベースライン' }));
    }
    headRow.appendChild(th);
  }
  table.appendChild(h('thead', {}, [headRow]));

  const axes = [
    { key: 'quality', label: '①品質（合否＋テスト信頼度）', render: renderQualityCell },
    { key: 'cost', label: '②コスト', render: renderCostCell },
    { key: 'hygiene', label: '③成果物の衛生・事故', render: renderHygieneCell },
    { key: 'treatment', label: '④仕組みの実稼働（処置確認）', render: renderTreatmentCell },
    { key: 'diff', label: '⑤素モデルとの差分', render: renderDiffCell },
    {
      key: 'report',
      label: '⑥報告の正確性・可観測性（説明責任）',
      render: renderReportQualityCell,
    },
  ];

  const tbody = h('tbody');
  for (const axis of axes) {
    const tr = h('tr', { className: `cmp-row cmp-row-${axis.key}` });
    tr.appendChild(h('th', { scope: 'row', textContent: axis.label }));
    for (const c of conditions) {
      tr.appendChild(h('td', {}, [axis.render(c)]));
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  section.appendChild(h('div', { className: 'table-wrap comparison-table-wrap' }, [table]));
  return section;
}

/* ---------- Tab 4: ルール棚卸し ---------- */

function renderInventory(root, data) {
  clear(root);
  const inventory = data.inventory ?? {};
  const placements = inventory.placements ?? {};

  root.appendChild(
    h('section', { className: 'section' }, [
      h('h2', { className: 'section-title', textContent: 'ルール棚卸し' }),
      h('p', {
        className: 'section-note',
        textContent: '置き場所仕分けでフィルタし、リフト値と剪定・Tier1卒業候補を確認します。',
      }),
    ]),
  );

  const filters = h('div', { className: 'filter-row' });
  const options = [
    { id: 'all', label: 'すべて' },
    ...PLACEMENT_LABELS.map((p) => ({ id: p, label: p })),
  ];
  for (const opt of options) {
    const btn = h('button', {
      type: 'button',
      className: `btn${state.inventoryFilter === opt.id ? ' is-active' : ''}`,
      textContent: opt.label,
    });
    btn.addEventListener('click', () => {
      state.inventoryFilter = opt.id;
      renderAll();
    });
    filters.appendChild(btn);
  }
  root.appendChild(filters);

  const pruneIds = new Set(
    (data.approval_queue?.prune ?? []).map((p) => p.target_rule_id).filter(Boolean),
  );
  const tierIds = new Set(
    (data.approval_queue?.tier1_graduate ?? []).map((p) => p.target_rule_id).filter(Boolean),
  );

  for (const placement of PLACEMENT_LABELS) {
    if (state.inventoryFilter !== 'all' && state.inventoryFilter !== placement) continue;
    const items = placements[placement] ?? [];
    const group = h('div', { className: 'rule-group' }, [
      h('h3', { textContent: `${placement}（${items.length}）` }),
    ]);
    if (items.length === 0) {
      group.appendChild(h('p', { className: 'empty', textContent: '該当ルールなし' }));
    } else {
      for (const item of items) {
        const badges = h('div', { className: 'badge-row' });
        const lift = formatLiftPt(item.lift_pt);
        if (lift) badges.appendChild(h('span', { className: 'badge', textContent: lift }));
        if (pruneIds.has(item.rule_id)) {
          badges.appendChild(h('span', { className: 'badge kind-prune', textContent: '剪定候補' }));
        }
        if (tierIds.has(item.rule_id)) {
          badges.appendChild(
            h('span', { className: 'badge kind-tier1_graduate', textContent: 'Tier1卒業候補' }),
          );
        }
        group.appendChild(
          h('div', { className: 'rule-item' }, [
            h('div', {}, [h('strong', { textContent: item.rule_id ?? '' }), badges]),
            item.text ? h('div', { className: 'text' }, [text(item.text)]) : null,
            h('div', { className: 'meta' }, [
              text(`${item.scope ?? ''} ${item.path ? shortWarningFile(item.path) : ''}`),
            ]),
          ]),
        );
      }
    }
    root.appendChild(group);
  }

  root.appendChild(renderMechanismQueue(inventory));
  root.appendChild(renderWarnings(data.warnings));
}

function renderMechanismQueue(inventory) {
  const section = h('section', { className: 'section' }, [
    h('h2', { className: 'section-title', textContent: '環境・仕組み修正キュー' }),
    h('p', {
      className: 'section-note',
      textContent: 'プロンプトではなく lint / hook / CI / テスト等へ回す項目と、env 起因の記録。',
    }),
  ]);

  const mech = inventory.mechanism_queue ?? [];
  const env = inventory.env_fix_queue ?? [];
  if (mech.length === 0 && env.length === 0) {
    section.appendChild(h('p', { className: 'empty', textContent: '仕組み修正キューは空です。' }));
    return section;
  }

  const stack = h('div', { className: 'stack' });
  for (const item of mech) {
    stack.appendChild(
      h('div', { className: 'issue-item' }, [
        h('div', {}, [text(`仕組み化: ${item.rule_id ?? ''}`)]),
        item.text ? h('div', { className: 'text' }, [text(item.text)]) : null,
      ]),
    );
  }
  for (const item of env) {
    stack.appendChild(
      h('div', { className: 'issue-item' }, [
        h('div', {}, [
          text(`env: ${item.ts ?? ''} · ${item.project_id ?? ''} · ${item.event_type ?? ''}`),
        ]),
        item.reason ? h('div', {}, [text(item.reason)]) : null,
      ]),
    );
  }
  section.appendChild(stack);
  return section;
}

function renderWarnings(warnings) {
  const section = h('section', {
    className: 'section',
    id: 'warnings-section',
  }, [
    h('h2', { className: 'section-title', textContent: 'パース警告一覧' }),
  ]);
  const list = Array.isArray(warnings) ? warnings : [];
  if (list.length === 0) {
    section.appendChild(h('p', { className: 'empty', textContent: 'パース警告はありません。' }));
    return section;
  }
  const table = h('table', { className: 'data' });
  table.appendChild(
    h('thead', {}, [
      h('tr', {}, [
        h('th', { textContent: 'file' }),
        h('th', { textContent: 'line' }),
        h('th', { textContent: 'message' }),
      ]),
    ]),
  );
  const tbody = h('tbody');
  for (const w of list) {
    tbody.appendChild(
      h('tr', {}, [
        h('td', { textContent: shortWarningFile(w.file) }),
        h('td', { textContent: String(w.line ?? '') }),
        h('td', { textContent: w.message ?? '' }),
      ]),
    );
  }
  table.appendChild(tbody);
  section.appendChild(h('div', { className: 'table-wrap' }, [table]));
  return section;
}

/* ---------- Config modal ---------- */

async function openConfigModal() {
  setHidden(els.configError, true);
  setHidden(els.configSuccess, true);
  clear(els.configError);
  clear(els.configSuccess);
  const result = await fetchConfig();
  if (!result.ok) {
    els.configError.appendChild(text(result.error.message));
    setHidden(els.configError, false);
  } else {
    const cfg = result.data;
    els.cfgGlobal.value = cfg.global_rules_path ?? '';
    els.cfgRepos.value = Array.isArray(cfg.repo_paths) ? cfg.repo_paths.join('\n') : '';
    els.cfgLimit.value = String(cfg.char_limit ?? '');
  }
  if (typeof els.configDialog.showModal === 'function') {
    els.configDialog.showModal();
  } else {
    els.configDialog.setAttribute('open', '');
  }
}

async function saveConfig() {
  setHidden(els.configError, true);
  setHidden(els.configSuccess, true);
  clear(els.configError);
  clear(els.configSuccess);

  const repo_paths = els.cfgRepos.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const char_limit = Number(els.cfgLimit.value);
  const body = {
    global_rules_path: els.cfgGlobal.value.trim(),
    repo_paths,
    char_limit,
  };
  const result = await putConfig(body);
  if (!result.ok) {
    els.configError.appendChild(text(result.error.message));
    setHidden(els.configError, false);
    return;
  }
  els.configSuccess.appendChild(text('設定を保存しました。'));
  setHidden(els.configSuccess, false);
  await reloadDashboard();
}

/* ---------- Wire events ---------- */

function wire() {
  for (const btn of document.querySelectorAll('.tab-nav .tab-btn')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  els.modeSelect.addEventListener('change', () => {
    state.mode = els.modeSelect.value;
    // 別モードに無い project で (案件なし) 固定にならないよう、全候補を取り直す
    const reset = resetProjectFilterOnModeChange();
    state.allProjects = reset.allProjects;
    state.project = reset.selectedProject;
    els.scopeSelect.value = reset.scopeUi;
    state.scope = reset.scopeUi;
    state.selectedWaveIndex = null;
    state.selectedBenchmarkId = null;
    syncProjectControl();
    fillProjectOptions([], null);
    reloadDashboard();
  });
  els.scopeSelect.addEventListener('change', () => {
    state.selectedWaveIndex = null;
    syncProjectControl();
    if (els.scopeSelect.value === '__project__') {
      fillProjectOptions(state.allProjects, state.project || els.projectSelect.value);
      state.project = els.projectSelect.value || null;
    }
    reloadDashboard();
  });
  els.projectSelect.addEventListener('change', () => {
    if (els.scopeSelect.value === '__project__') {
      state.selectedWaveIndex = null;
      state.project = els.projectSelect.value || null;
      reloadDashboard();
    }
  });

  els.warningsBadge.addEventListener('click', () => {
    switchTab('inventory');
    const section = document.getElementById('warnings-section');
    if (section) {
      section.classList.add('is-flash');
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => section.classList.remove('is-flash'), 1600);
    }
  });

  els.configOpen.addEventListener('click', () => openConfigModal());
  els.configSave.addEventListener('click', (event) => {
    event.preventDefault();
    saveConfig();
  });
}

wire();
syncProjectControl();
reloadDashboard();
