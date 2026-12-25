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
    inventory: document.getElementById('panel-inventory'),
  },
};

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
        }
      : { mode: state.mode, scope: els.scopeSelect.value, project: null };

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
  const height = 220;
  const padding = 28;
  const work = seriesToSvgCoords(series, 'work_pass_rate', { width, height, padding });
  const hidden = seriesToSvgCoords(series, 'hidden_pass_rate', { width, height, padding });
  const base = seriesToSvgCoords(series, 'base_pass_rate', { width, height, padding });
  const markers = modelUpdateMarkerXs(series, { width, padding });

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('class', 'chart-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '合格率推移グラフ');

  // axes
  const axis = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  axis.setAttribute('x1', String(padding));
  axis.setAttribute('y1', String(height - padding));
  axis.setAttribute('x2', String(width - padding));
  axis.setAttribute('y2', String(height - padding));
  axis.setAttribute('stroke', 'rgba(21,32,43,0.35)');
  svg.appendChild(axis);

  for (const m of markers) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', String(m.x));
    line.setAttribute('x2', String(m.x));
    line.setAttribute('y1', String(padding));
    line.setAttribute('y2', String(height - padding));
    line.setAttribute('stroke', 'rgba(138,90,0,0.7)');
    line.setAttribute('stroke-dasharray', '4 3');
    svg.appendChild(line);
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('x', String(m.x + 4));
    label.setAttribute('y', String(padding + 10));
    label.setAttribute('fill', '#8a5a00');
    label.setAttribute('font-size', '10');
    label.textContent = series[m.index]?.model_version ?? 'update';
    svg.appendChild(label);
  }

  function addPolyline(points, color) {
    if (!points) return;
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', color);
    poly.setAttribute('stroke-width', '2');
    poly.setAttribute('points', points);
    svg.appendChild(poly);
  }
  addPolyline(work.points, '#0b6e4f');
  addPolyline(hidden.points, '#3a6280');
  addPolyline(base.points, '#8a5a00');

  for (const c of work.coords) {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', String(c.x));
    circle.setAttribute('cy', String(c.y));
    circle.setAttribute('r', '4');
    circle.setAttribute('fill', '#0b6e4f');
    circle.setAttribute('class', 'point');
    circle.addEventListener('click', () => {
      state.selectedWaveIndex = c.index;
      renderAll();
    });
    svg.appendChild(circle);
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
