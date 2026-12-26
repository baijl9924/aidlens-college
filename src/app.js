/**
 * AidLens application controller.
 * Strict DOM creation via document.createElement (zero innerHTML sinks).
 */

import { PRESET_OFFERS, DEFAULT_ASSUMPTIONS } from './presets.js';
import { parseOfferLetter, normalizeOffer } from './parser.js';
import { projectOffer } from './finance.js';
import { createGradBuddyClient, GRADBUDDY_BASE_URL } from './gradbuddy.js';
import { generateAppealLetter, buildExportBundle } from './appeal.js';
import {
  renderCostBreakdownChart,
  renderTrajectoryChart,
  renderBorrowingMixChart,
} from './charts.js';

const STORAGE_KEY = 'aidlens-state-v1';
const THEME_KEY = 'aidlens-color-scheme';

const fmtUsd = (n) => `$${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const fmtPct = (n) => `${(Number(n) * 100).toFixed(1)}%`;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === null || val === undefined || val === false) continue;
    if (key === 'className') node.className = val;
    else if (key === 'textContent') node.textContent = String(val);
    else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (val === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(val));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function clearAndAppend(container, ...nodes) {
  container.replaceChildren(...nodes.filter(Boolean));
}

function loadPresets() {
  return PRESET_OFFERS.map((p) =>
    parseOfferLetter(p.rawText, {
      id: p.id,
      shortName: p.shortName,
      ipedsId: p.ipedsId,
      homeState: p.homeState,
      degreeType: p.degreeType,
      major: p.major,
      programYears: p.programYears,
      familyIncomeDefault: p.familyIncomeDefault,
      familyContribution: p.familyContribution,
      startingSalary: p.startingSalary,
      salarySource: p.salarySource,
      tag: p.tag,
    }),
  );
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.offers) && parsed.offers.length > 0) {
        return {
          offers: parsed.offers.map(normalizeOffer),
          assumptions: { ...DEFAULT_ASSUMPTIONS, ...(parsed.assumptions || {}) },
        };
      }
    }
  } catch {
    // Ignore storage read failures (private browsing / restricted storage)
  }
  return {
    offers: loadPresets(),
    assumptions: { ...DEFAULT_ASSUMPTIONS },
  };
}

function saveState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ offers: state.offers, assumptions: state.assumptions }),
    );
  } catch {
    // Ignore storage write failures
  }
}

const state = {
  ...loadState(),
  chartMode: 'roi',
  health: null,
  gradBuddyPlans: {},
  benchmark: null,
  selectedOptimizeId: null,
  appealTargetId: null,
  appealCompetitorId: null,
  projections: {},
};

const client = createGradBuddyClient();

function announce(msg) {
  const live = document.getElementById('live-announcer');
  if (live) live.textContent = msg;
}

function syncSelectedIds() {
  if (!state.offers.length) return;
  const ids = new Set(state.offers.map((o) => o.id));
  if (!state.selectedOptimizeId || !ids.has(state.selectedOptimizeId)) {
    state.selectedOptimizeId = state.offers[1]?.id || state.offers[0].id;
  }
  if (!state.appealTargetId || !ids.has(state.appealTargetId)) {
    // Default target to highest true net cost offer
    const worst = [...state.offers].sort((a, b) => b.trueNetPrice - a.trueNetPrice)[0];
    state.appealTargetId = worst.id;
  }
  if (!state.appealCompetitorId || !ids.has(state.appealCompetitorId) || state.appealCompetitorId === state.appealTargetId) {
    const best = [...state.offers]
      .filter((o) => o.id !== state.appealTargetId)
      .sort((a, b) => a.trueNetPrice - b.trueNetPrice)[0];
    state.appealCompetitorId = best?.id || state.offers[0].id;
  }
}

function computeProjections() {
  const map = {};
  for (const offer of state.offers) {
    map[offer.id] = projectOffer(offer, state.assumptions);
  }
  state.projections = map;
}

function renderKpis() {
  const grid = document.getElementById('kpi-grid');
  const sortedNet = [...state.offers].sort((a, b) => a.trueNetPrice - b.trueNetPrice);
  const lowestNet = sortedNet[0];
  const totalDisguised = state.offers.reduce((s, o) => s + (o.disguisedAid || 0), 0);
  const worstTrap = [...state.offers].sort((a, b) => b.disguisedAid - a.disguisedAid)[0];
  const bestNpv = [...state.offers]
    .map((o) => ({ o, p: state.projections[o.id] }))
    .sort((a, b) => b.p.npv10Yr - a.p.npv10Yr)[0];
  const gbBestSave = Object.values(state.gradBuddyPlans)
    .map((r) => r.savingsVsMinimum || 0)
    .reduce((m, v) => Math.max(m, v), 0);

  clearAndAppend(
    grid,
    el(
      'div',
      { className: 'kpi-card', 'data-tone': 'good' },
      el('p', { className: 'kpi-label', textContent: 'Lowest Net / Yr' }),
      el('p', { className: 'kpi-value', textContent: lowestNet ? fmtUsd(lowestNet.trueNetPrice) : '$0' }),
      el('p', { className: 'kpi-sub', textContent: lowestNet ? lowestNet.shortName : 'None' }),
    ),
    el(
      'div',
      { className: 'kpi-card', 'data-tone': totalDisguised > 0 ? 'danger' : 'good' },
      el('p', { className: 'kpi-label', textContent: 'Disguised Aid' }),
      el('p', { className: 'kpi-value', textContent: fmtUsd(totalDisguised) }),
      el('p', {
        className: 'kpi-sub',
        textContent: worstTrap && worstTrap.disguisedAid > 0 ? `Top: ${worstTrap.shortName}` : 'All transparent',
      }),
    ),
    el(
      'div',
      { className: 'kpi-card', 'data-tone': 'brand' },
      el('p', { className: 'kpi-label', textContent: 'Best 10-Yr NPV' }),
      el('p', { className: 'kpi-value', textContent: bestNpv ? fmtUsd(bestNpv.p.npv10Yr) : '$0' }),
      el('p', { className: 'kpi-sub', textContent: bestNpv ? bestNpv.o.shortName : 'None' }),
    ),
    el(
      'div',
      { className: 'kpi-card', 'data-tone': gbBestSave > 0 ? 'good' : '' },
      el('p', { className: 'kpi-label', textContent: 'Solver Savings' }),
      el('p', { className: 'kpi-value', textContent: gbBestSave > 0 ? fmtUsd(gbBestSave) : 'Run tab 3' }),
      el('p', {
        className: 'kpi-sub',
        textContent: gbBestSave > 0 ? 'vs min payment' : 'Live highs-wasm',
      }),
    ),
  );
}

function renderCompareTab() {
  const banner = document.getElementById('trap-banner');
  const worst = [...state.offers].sort((a, b) => b.disguisedAid - a.disguisedAid)[0];

  if (worst && worst.disguisedAid > 500) {
    banner.setAttribute('data-clean', 'false');
    clearAndAppend(
      banner,
      el(
        'div',
        {},
        el('strong', {
          textContent: `Trap detected in ${worst.shortName}: ${fmtUsd(worst.disguisedAid)} of "aid" is actually debt or earned work-study`,
        }),
        el('p', {
          textContent: `${worst.shortName} displays ${fmtUsd(worst.claimedAidTotal)} in "total aid" (${worst.trapPercent}% disguised), pushing true annual net price to ${fmtUsd(worst.trueNetPrice)}.`,
        }),
      ),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        textContent: 'Draft Appeal Letter',
        onClick: () => {
          state.appealTargetId = worst.id;
          syncSelectedIds();
          renderAppealTab();
          activateTab('tab-appeal');
        },
      }),
    );
  } else {
    banner.setAttribute('data-clean', 'true');
    clearAndAppend(
      banner,
      el(
        'div',
        {},
        el('strong', { textContent: 'All current offers separate gift aid cleanly from loans' }),
        el('p', { textContent: 'Paste another financial aid award letter to test for disguised Parent PLUS or private loan bundling.' }),
      ),
    );
  }

  // Offer cards
  const bestNet = Math.min(...state.offers.map((o) => o.trueNetPrice));
  const cards = state.offers.map((o) => {
    const p = state.projections[o.id];
    const isBest = o.trueNetPrice === bestNet;
    return el(
      'article',
      { className: 'offer-card', 'data-best': isBest ? 'true' : 'false' },
      el(
        'div',
        { className: 'offer-card-top' },
        el(
          'div',
          {},
          el('h3', { className: 'offer-name', textContent: o.shortName }),
          el('p', { className: 'offer-tag', textContent: `${o.tag} · ${o.programYears} yr` }),
        ),
        el('span', {
          className: 'grade-badge',
          'data-grade': o.transparencyGrade,
          title: `Transparency Score: ${o.transparencyScore}/100`,
          textContent: o.transparencyGrade,
        }),
      ),
      el(
        'div',
        {},
        el('span', { className: 'offer-metric-big', textContent: fmtUsd(o.trueNetPrice) }),
        el('span', { className: 'muted', textContent: ' / yr true net' }),
      ),
      el(
        'dl',
        { className: 'offer-rows' },
        el('div', { className: 'offer-row' }, el('dt', { textContent: 'Annual COA' }), el('dd', { textContent: fmtUsd(o.totalCOA) })),
        el('div', { className: 'offer-row' }, el('dt', { textContent: 'Free gift aid' }), el('dd', { className: 'is-grant', textContent: fmtUsd(o.freeGrants) })),
        el('div', { className: 'offer-row' }, el('dt', { textContent: 'Disguised loans/WS' }), el('dd', { className: o.disguisedAid > 500 ? 'is-danger' : '', textContent: fmtUsd(o.disguisedAid) })),
        el('div', { className: 'offer-row' }, el('dt', { textContent: 'Balance at grad' }), el('dd', { textContent: fmtUsd(p.totalBalanceAtGrad) })),
      ),
      el(
        'div',
        { className: 'offer-card-foot' },
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          textContent: 'Optimize',
          onClick: () => {
            state.selectedOptimizeId = o.id;
            renderGradBuddyTab();
            activateTab('tab-gradbuddy');
          },
        }),
        state.offers.length > 1
          ? el('button', {
              type: 'button',
              className: 'btn btn-danger-ghost',
              textContent: 'Remove',
              'aria-label': `Remove ${o.shortName}`,
              onClick: () => {
                state.offers = state.offers.filter((x) => x.id !== o.id);
                saveState();
                refreshAll();
                announce(`Removed ${o.shortName}`);
              },
            })
          : null,
      ),
    );
  });
  clearAndAppend(document.getElementById('offer-cards'), ...cards);

  // Stacked cost breakdown chart
  clearAndAppend(document.getElementById('cost-chart-slot'), renderCostBreakdownChart(state.offers));

  // Responsive comparison table
  const tbody = document.getElementById('compare-tbody');
  clearAndAppend(
    tbody,
    ...state.offers.map((o) => {
      const p = state.projections[o.id];
      return el(
        'tr',
        {},
        el('th', { scope: 'row', textContent: o.shortName }),
        el('td', { textContent: fmtUsd(o.totalCOA) }),
        el('td', { className: 'tone-good', textContent: fmtUsd(o.freeGrants) }),
        el('td', { className: o.disguisedAid > 500 ? 'tone-danger' : '', textContent: fmtUsd(o.disguisedAid) }),
        el('td', { textContent: fmtUsd(o.trueNetPrice) }),
        el('td', { textContent: fmtUsd(p.totalBalanceAtGrad) }),
        el('td', { className: p.npv10Yr >= 0 ? 'tone-good' : 'tone-danger', textContent: fmtUsd(p.npv10Yr) }),
        el(
          'td',
          {},
          el('span', { className: 'grade-badge', 'data-grade': o.transparencyGrade, textContent: o.transparencyGrade }),
        ),
      );
    }),
  );

  // Trap diagnostics grid
  const trapItems = [];
  for (const o of state.offers) {
    for (const t of o.traps.slice(0, 2)) {
      if (t.severity === 'info' && trapItems.length >= 6) continue;
      trapItems.push(
        el(
          'div',
          { className: 'trap-item', 'data-severity': t.severity },
          el('strong', { textContent: `${o.shortName}: ${t.title}` }),
          el('p', { textContent: t.detail }),
        ),
      );
    }
  }
  clearAndAppend(document.getElementById('trap-detail-list'), ...trapItems.slice(0, 6));
}

function renderRoiTab() {
  const isBal = state.chartMode === 'balance';
  document.getElementById('btn-chart-roi').classList.toggle('active', !isBal);
  document.getElementById('btn-chart-roi').setAttribute('aria-pressed', String(!isBal));
  document.getElementById('btn-chart-balance').classList.toggle('active', isBal);
  document.getElementById('btn-chart-balance').setAttribute('aria-pressed', String(isBal));

  document.getElementById('roi-chart-title').textContent = isBal
    ? '10-Year Remaining Loan Balance Curve'
    : '10-Year Cumulative Net Earnings Advantage';
  document.getElementById('roi-chart-subtitle').textContent = isBal
    ? 'Shows principal remaining each year post-graduation under the selected repayment plan.'
    : 'Earnings lift over $42k baseline minus foregone in-school wages, family cash, and loan payments. Crossing $0 marks full break-even.';

  clearAndAppend(
    document.getElementById('roi-chart-slot'),
    renderTrajectoryChart(state.offers, state.projections, state.chartMode),
  );

  const planKey =
    state.assumptions.repaymentPlan === 'extended20'
      ? 'extended20'
      : state.assumptions.repaymentPlan === 'idr'
        ? 'idr'
        : 'standard10';

  const tbody = document.getElementById('roi-tbody');
  clearAndAppend(
    tbody,
    ...state.offers.map((o) => {
      const p = state.projections[o.id];
      const rep = p.repayment[planKey];
      return el(
        'tr',
        {},
        el('th', { scope: 'row', textContent: o.shortName }),
        el('td', { textContent: fmtUsd(p.totalBalanceAtGrad) }),
        el('td', { textContent: fmtUsd(p.totalInSchoolInterest + p.totalOriginationFees) }),
        el('td', { textContent: `${fmtUsd(rep.monthly)}/mo` }),
        el('td', { textContent: fmtUsd(rep.totalPaid) }),
        el('td', { textContent: `${p.debtToSalary.toFixed(2)}x` }),
        el('td', { textContent: p.breakEvenYear !== null ? `Yr ${p.breakEvenYear}` : '> 10 yrs' }),
        el('td', { className: `tone-${p.stress.color}`, textContent: p.stress.label }),
      );
    }),
  );

  // Sync slider readouts
  document.getElementById('val-inflation').textContent = fmtPct(state.assumptions.tuitionInflationRate);
  document.getElementById('val-salary-mult').textContent = `${Math.round(state.assumptions.salaryMultiplier * 100)}%`;
  document.getElementById('val-extra').textContent = `${fmtUsd(state.assumptions.extraMonthlyPayment)}/mo`;
  document.getElementById('val-discount').textContent = fmtPct(state.assumptions.discountRate);
}

function renderGradBuddyTab() {
  const select = document.getElementById('gb-offer-select');
  clearAndAppend(
    select,
    ...state.offers.map((o) =>
      el('option', { value: o.id, selected: o.id === state.selectedOptimizeId, textContent: `${o.shortName} (${o.degreeType})` }),
    ),
  );
  const selected = state.offers.find((o) => o.id === state.selectedOptimizeId) || state.offers[0];
  if (selected) {
    const incInput = document.getElementById('gb-income-input');
    const stInput = document.getElementById('gb-state-input');
    if (document.activeElement !== incInput) incInput.value = String(selected.familyIncomeDefault || 75000);
    if (document.activeElement !== stInput) stInput.value = selected.homeState || 'MN';
  }

  const planOut = document.getElementById('gb-plan-output');
  const planRes = selected ? state.gradBuddyPlans[selected.id] : null;
  if (planRes) {
    const nodes = [
      el('span', {
        className: 'provenance-pill',
        'data-source': planRes.source,
        textContent:
          planRes.source === 'live'
            ? `LIVE GradBuddy (${planRes.engine}${planRes.provenOptimal ? ' · optimal' : ''})`
            : `LOCAL FALLBACK (${planRes.fallbackReason || 'offline'})`,
      }),
      el('strong', { textContent: planRes.explanation?.title || 'Optimized borrowing plan' }),
      el('p', { className: 'muted', style: 'margin:0', textContent: planRes.explanation?.lead || '' }),
      el(
        'div',
        { className: 'gb-kpi-strip' },
        el('div', { className: 'gb-mini' }, el('span', { textContent: 'Total borrowed' }), el('strong', { textContent: fmtUsd(planRes.totalBorrowed) })),
        el('div', { className: 'gb-mini' }, el('span', { textContent: 'Optimized cost' }), el('strong', { textContent: fmtUsd(planRes.optimizedTotalCost) })),
        el('div', { className: 'gb-mini' }, el('span', { textContent: 'Saved vs min' }), el('strong', { style: 'color: var(--grant)', textContent: fmtUsd(planRes.savingsVsMinimum) })),
      ),
      renderBorrowingMixChart(planRes.loans || []),
    ];
    if (planRes.explanation?.details?.length) {
      nodes.push(
        el(
          'ul',
          { className: 'gb-details-list' },
          ...planRes.explanation.details.map((d) => el('li', { textContent: d })),
        ),
      );
    }
    if (planRes.linkUrl) {
      nodes.push(
        el(
          'div',
          { className: 'toolbar-inline' },
          el('a', {
            href: planRes.linkUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
            className: 'btn btn-primary btn-sm',
            textContent: 'Open Signed Plan on GradBuddy',
          }),
          planRes.partnerNote
            ? el('span', { className: 'fine-print', textContent: 'Cryptographically signed link generated live.' })
            : null,
        ),
      );
    }
    clearAndAppend(planOut, ...nodes);
  } else {
    clearAndAppend(
      planOut,
      el('p', {
        className: 'muted',
        style: 'margin:0',
        textContent: `Ready to solve ${selected ? selected.shortName : 'selected offer'} via POST ${GRADBUDDY_BASE_URL}/v1/plan with fill_defaults: false.`,
      }),
    );
  }

  const benchOut = document.getElementById('gb-bench-output');
  const b = state.benchmark;
  if (b && selected && b.offerId === selected.id) {
    const gapTone = b.shortfall > 500 ? 'var(--danger)' : 'var(--grant)';
    const nodes = [
      el('span', {
        className: 'provenance-pill',
        'data-source': b.source,
        textContent: b.source === 'live' ? 'LIVE GradBuddy Benchmark' : 'LOCAL FALLBACK Estimate',
      }),
      el('strong', {
        textContent:
          b.shortfall > 500
            ? `Potential grant shortfall: ${fmtUsd(b.shortfall)}/yr below model estimate`
            : `Offer matches or exceeds GradBuddy grant estimate`,
      }),
      el(
        'div',
        { className: 'gb-kpi-strip' },
        el('div', { className: 'gb-mini' }, el('span', { textContent: 'Your gift aid' }), el('strong', { textContent: fmtUsd(b.offerAnnualGrants) })),
        el('div', { className: 'gb-mini' }, el('span', { textContent: 'Model estimate' }), el('strong', { textContent: fmtUsd(b.estimatedAnnualGrants) })),
        el('div', { className: 'gb-mini' }, el('span', { textContent: 'Shortfall gap' }), el('strong', { style: `color:${gapTone}`, textContent: fmtUsd(Math.max(0, b.shortfall)) })),
      ),
      el('p', {
        className: 'muted',
        style: 'margin:0',
        textContent: `For $${b.familyIncome.toLocaleString('en-US')} income (${b.state}) at ${b.schoolName}. Projected 2031 pay: ${fmtUsd(b.projectedSalary)}/yr${b.freeTuitionFlag ? ` · Aid tier: ${String(b.freeTuitionFlag).replace(/_/g, ' ')}` : ''}.`,
      }),
    ];
    if (b.shortfall > 500) {
      nodes.push(
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          textContent: 'Cite Shortfall in Appeal Letter',
          onClick: () => {
            state.appealTargetId = b.offerId;
            syncSelectedIds();
            renderAppealTab();
            activateTab('tab-appeal');
          },
        }),
      );
    }
    clearAndAppend(benchOut, ...nodes);
  }
}

function getCurrentAppealText() {
  const target = state.offers.find((o) => o.id === state.appealTargetId) || state.offers[0];
  const comp = state.offers.find((o) => o.id === state.appealCompetitorId && o.id !== target?.id) || null;
  return generateAppealLetter({
    targetOffer: target,
    competitorOffer: comp,
    targetProj: target ? state.projections[target.id] : null,
    competitorProj: comp ? state.projections[comp.id] : null,
    benchmark: state.benchmark,
    studentName: document.getElementById('appeal-student-name').value.trim() || 'Alex Rivera',
    termLabel: document.getElementById('appeal-term').value.trim() || '2026-2027 Academic Year',
    specialCircumstance: document.getElementById('appeal-notes').value || '',
  });
}

function renderAppealTab() {
  const targetSel = document.getElementById('appeal-target');
  const compSel = document.getElementById('appeal-competitor');

  clearAndAppend(
    targetSel,
    ...state.offers.map((o) =>
      el('option', { value: o.id, selected: o.id === state.appealTargetId, textContent: `${o.shortName} (${fmtUsd(o.trueNetPrice)}/yr net)` }),
    ),
  );
  clearAndAppend(
    compSel,
    el('option', { value: '', selected: !state.appealCompetitorId, textContent: 'None (standalone appeal)' }),
    ...state.offers
      .filter((o) => o.id !== state.appealTargetId)
      .map((o) =>
        el('option', { value: o.id, selected: o.id === state.appealCompetitorId, textContent: `${o.shortName} (${fmtUsd(o.trueNetPrice)}/yr net)` }),
      ),
  );

  const text = getCurrentAppealText();
  document.getElementById('appeal-preview').textContent = text;
  document.getElementById('appeal-status').textContent = `${text.split(/\s+/).filter(Boolean).length} words`;
}

function renderApiStatus() {
  const pill = document.getElementById('btn-api-status');
  const label = document.getElementById('api-status-label');
  if (client.isForceOffline()) {
    pill.setAttribute('data-live', 'false');
    label.textContent = 'GradBuddy: Offline Mode';
  } else if (state.health?.live) {
    pill.setAttribute('data-live', 'true');
    label.textContent = `GradBuddy: Live (${state.health.engine})`;
  } else if (state.health === null) {
    pill.removeAttribute('data-live');
    label.textContent = 'GradBuddy: Probing';
  } else {
    pill.setAttribute('data-live', 'false');
    label.textContent = 'GradBuddy: Fallback';
  }
}

function renderWireDialog() {
  const healthBox = document.getElementById('wire-health-summary');
  if (client.isForceOffline()) {
    healthBox.textContent = 'Mode: Offline fallback forced by user. Zero outbound requests are sent.';
  } else if (state.health?.live) {
    healthBox.textContent = `Status: OK · engine=${state.health.engine} · version=${state.health.version} · signed_links=${state.health.signed}`;
  } else {
    healthBox.textContent = `Status: Unreachable (${state.health?.error || 'not yet probed'}). Local deterministic fallback active.`;
  }

  const logBox = document.getElementById('wire-log-entries');
  const entries = client.getWireLog();
  if (!entries.length) {
    clearAndAppend(logBox, el('p', { className: 'muted', textContent: 'No API calls recorded yet.' }));
    return;
  }
  clearAndAppend(
    logBox,
    ...entries.map((e) =>
      el(
        'div',
        { className: 'wire-entry' },
        el(
          'div',
          { className: 'field-row' },
          el('strong', { className: 'mono', textContent: `${e.method} ${e.path}` }),
          el('span', { className: 'mono muted', textContent: `${e.status || 'ERR'} · ${e.elapsedMs}ms · ${e.source}` }),
        ),
        e.error ? el('p', { style: 'margin:0;color:var(--danger)', textContent: e.error }) : null,
        e.requestPreview ? el('pre', { textContent: `REQ: ${e.requestPreview}` }) : null,
        e.responsePreview ? el('pre', { textContent: `RES: ${e.responsePreview}` }) : null,
      ),
    ),
  );
}

function refreshAll() {
  syncSelectedIds();
  computeProjections();
  renderKpis();
  renderCompareTab();
  renderRoiTab();
  renderGradBuddyTab();
  renderAppealTab();
  renderApiStatus();
}

/* TAB SWITCHING (WAI-ARIA tabs + hidden="until-found" + beforematch) */
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = [...document.querySelectorAll('[role="tabpanel"]')];

function activateTab(tabId, focusTab = false) {
  const target = tabs.find((t) => t.id === tabId) || tabs[0];
  for (const t of tabs) {
    const selected = t === target;
    t.setAttribute('aria-selected', String(selected));
    t.setAttribute('tabindex', selected ? '0' : '-1');
    const panel = document.getElementById(t.getAttribute('data-panel'));
    if (panel) {
      if (selected) {
        panel.removeAttribute('hidden');
      } else {
        panel.hidden = 'until-found';
      }
    }
  }
  if (focusTab) target.focus();
}

tabs.forEach((tab, idx) => {
  tab.addEventListener('click', () => activateTab(tab.id));
  tab.addEventListener('keydown', (e) => {
    let nextIdx = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      activateTab(tabs[nextIdx].id, true);
    }
  });
});

panels.forEach((panel) => {
  panel.addEventListener('beforematch', () => {
    const matchingTab = tabs.find((t) => t.getAttribute('data-panel') === panel.id);
    if (matchingTab) activateTab(matchingTab.id);
  });
});

/* DIALOG LIGHT-DISMISS FALLBACK (per Modern Web Guidance) */
function installLightDismissFallback(dialog) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) dialog.close();
  });
}

const pasteDialog = document.getElementById('paste-dialog');
const wireDialog = document.getElementById('wire-dialog');
installLightDismissFallback(pasteDialog);
installLightDismissFallback(wireDialog);

function updatePastePreview() {
  const raw = document.getElementById('paste-textarea').value;
  const box = document.getElementById('paste-preview');
  if (!raw.trim()) {
    clearAndAppend(box, el('span', { className: 'muted', textContent: 'Live parser preview will appear here as you type or paste.' }));
    return;
  }
  const parsed = parseOfferLetter(raw, {
    shortName: document.getElementById('paste-name').value.trim() || undefined,
    startingSalary: Number(document.getElementById('paste-salary').value) || 82000,
    familyContribution: Number(document.getElementById('paste-family').value) || 3000,
  });
  clearAndAppend(
    box,
    el('strong', { textContent: `${parsed.shortName} · Transparency Grade ${parsed.transparencyGrade} (${parsed.transparencyScore}/100) · ${parsed.lineItems.length} lines detected` }),
    el('div', {
      className: 'mono',
      textContent: `COA ${fmtUsd(parsed.totalCOA)} | Free Grants ${fmtUsd(parsed.freeGrants)} | Disguised Aid ${fmtUsd(parsed.disguisedAid)} | True Net ${fmtUsd(parsed.trueNetPrice)}/yr`,
    }),
    parsed.traps.length
      ? el('span', { style: 'color:var(--danger)', textContent: `Flags: ${parsed.traps.map((t) => t.title).join('; ')}` })
      : el('span', { style: 'color:var(--grant)', textContent: 'No hidden traps detected.' }),
  );
}

/* DOWNLOAD HELPER */
function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  const bundle = buildExportBundle({
    offers: state.offers,
    projections: state.projections,
    assumptions: state.assumptions,
    gradBuddyResults: state.gradBuddyPlans,
    benchmark: state.benchmark,
    appealText: getCurrentAppealText(),
  });
  downloadBlob('aidlens-comparison.json', JSON.stringify(bundle, null, 2), 'application/json');
  announce('Exported AidLens comparison JSON');
}

/* EVENT WIRING */
document.getElementById('btn-theme-toggle').addEventListener('click', () => {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const currentRendered = meta.content === 'light' || meta.content === 'dark' ? meta.content : sysDark ? 'dark' : 'light';
  const target = currentRendered === 'dark' ? 'light' : 'dark';
  const matchesSystem = target === (sysDark ? 'dark' : 'light');
  if (matchesSystem) {
    meta.content = 'light dark';
    try { localStorage.removeItem(THEME_KEY); } catch {}
  } else {
    meta.content = target;
    try { localStorage.setItem(THEME_KEY, target); } catch {}
  }
});

window.addEventListener('storage', (e) => {
  if (e.key === THEME_KEY) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    meta.content = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'light dark';
  }
});

document.getElementById('btn-paste-open').addEventListener('click', () => {
  updatePastePreview();
  pasteDialog.showModal();
});
document.getElementById('btn-paste-close').addEventListener('click', () => pasteDialog.close());
document.getElementById('btn-paste-cancel').addEventListener('click', () => pasteDialog.close());

document.querySelectorAll('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = PRESET_OFFERS.find((p) => p.id === btn.getAttribute('data-sample'));
    if (!preset) return;
    document.getElementById('paste-textarea').value = preset.rawText;
    document.getElementById('paste-name').value = preset.shortName;
    document.getElementById('paste-salary').value = String(preset.startingSalary);
    document.getElementById('paste-family').value = String(preset.familyContribution);
    updatePastePreview();
  });
});

['paste-textarea', 'paste-name', 'paste-salary', 'paste-family'].forEach((id) => {
  document.getElementById(id).addEventListener('input', updatePastePreview);
});

document.getElementById('btn-paste-add').addEventListener('click', () => {
  const raw = document.getElementById('paste-textarea').value.trim();
  if (!raw) {
    updatePastePreview();
    return;
  }
  const offer = parseOfferLetter(raw, {
    shortName: document.getElementById('paste-name').value.trim() || undefined,
    startingSalary: Number(document.getElementById('paste-salary').value) || 82000,
    familyContribution: Number(document.getElementById('paste-family').value) || 3000,
  });
  state.offers.push(offer);
  state.selectedOptimizeId = offer.id;
  saveState();
  pasteDialog.close();
  document.getElementById('paste-textarea').value = '';
  document.getElementById('paste-name').value = '';
  refreshAll();
  activateTab('tab-compare');
  announce(`Added ${offer.shortName} with Grade ${offer.transparencyGrade}`);
});

document.getElementById('btn-reset-presets').addEventListener('click', () => {
  state.offers = loadPresets();
  state.gradBuddyPlans = {};
  state.benchmark = null;
  saveState();
  refreshAll();
  announce('Loaded four realistic sample offers');
});

document.getElementById('btn-export-json-top').addEventListener('click', exportJson);
document.getElementById('btn-dl-json').addEventListener('click', exportJson);

// Simulator controls
document.getElementById('ctrl-plan').addEventListener('change', (e) => {
  state.assumptions.repaymentPlan = e.target.value;
  saveState();
  computeProjections();
  renderKpis();
  renderCompareTab();
  renderRoiTab();
});
document.getElementById('ctrl-inflation').addEventListener('input', (e) => {
  state.assumptions.tuitionInflationRate = Number(e.target.value) / 100;
  saveState();
  computeProjections();
  renderKpis();
  renderRoiTab();
});
document.getElementById('ctrl-salary-mult').addEventListener('input', (e) => {
  state.assumptions.salaryMultiplier = Number(e.target.value) / 100;
  saveState();
  computeProjections();
  renderKpis();
  renderRoiTab();
});
document.getElementById('ctrl-extra').addEventListener('input', (e) => {
  state.assumptions.extraMonthlyPayment = Number(e.target.value);
  saveState();
  computeProjections();
  renderRoiTab();
});
document.getElementById('ctrl-discount').addEventListener('input', (e) => {
  state.assumptions.discountRate = Number(e.target.value) / 100;
  saveState();
  computeProjections();
  renderKpis();
  renderCompareTab();
  renderRoiTab();
});
document.getElementById('btn-chart-roi').addEventListener('click', () => {
  state.chartMode = 'roi';
  renderRoiTab();
});
document.getElementById('btn-chart-balance').addEventListener('click', () => {
  state.chartMode = 'balance';
  renderRoiTab();
});

// GradBuddy controls
document.getElementById('gb-offer-select').addEventListener('change', (e) => {
  state.selectedOptimizeId = e.target.value;
  renderGradBuddyTab();
});

document.getElementById('btn-run-optimize').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const offer = state.offers.find((o) => o.id === state.selectedOptimizeId) || state.offers[0];
  if (!offer) return;
  const planMode = document.getElementById('gb-plan-select').value;
  btn.disabled = true;
  btn.textContent = 'Solving...';
  try {
    const res = await client.optimizeOffer(offer, state.assumptions, planMode);
    state.gradBuddyPlans[offer.id] = res;
    renderKpis();
    renderGradBuddyTab();
    renderWireDialog();
    announce(`GradBuddy plan ready for ${offer.shortName}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run GradBuddy Optimizer';
  }
});

document.getElementById('btn-sync-salary').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const offer = state.offers.find((o) => o.id === state.selectedOptimizeId) || state.offers[0];
  if (!offer || !offer.ipedsId) return;
  btn.disabled = true;
  btn.textContent = 'Fetching...';
  try {
    const major = await client.fetchMajorPay(offer.ipedsId, offer.degreeType, offer.major);
    if (major?.pay?.amount) {
      offer.startingSalary = Math.round(major.pay.amount);
      offer.salarySource = `GradBuddy live (${major.basis?.source || 'projected'}, ${major.basis?.projected_to_year || 2031})`;
      saveState();
      refreshAll();
      announce(`Updated ${offer.shortName} salary to ${fmtUsd(offer.startingSalary)}`);
    }
  } catch (err) {
    announce(`Salary lookup failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Fetch 2031 Major Pay';
    renderWireDialog();
  }
});

document.getElementById('btn-run-benchmark').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const offer = state.offers.find((o) => o.id === state.selectedOptimizeId) || state.offers[0];
  if (!offer) return;
  const income = Number(document.getElementById('gb-income-input').value) || 75000;
  const st = document.getElementById('gb-state-input').value.trim().toUpperCase() || offer.homeState;
  btn.disabled = true;
  btn.textContent = 'Checking...';
  try {
    const res = await client.benchmarkAid(offer, income, st);
    state.benchmark = res;
    renderGradBuddyTab();
    renderAppealTab();
    renderWireDialog();
    announce(`Benchmark check complete for ${offer.shortName}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Check Grant Benchmark';
  }
});

// Wire dialog
const openWire = () => {
  document.getElementById('chk-force-offline').checked = client.isForceOffline();
  renderWireDialog();
  wireDialog.showModal();
};
document.getElementById('btn-api-status').addEventListener('click', openWire);
document.getElementById('btn-open-wire-tab').addEventListener('click', openWire);
document.getElementById('btn-wire-close').addEventListener('click', () => wireDialog.close());
document.getElementById('chk-force-offline').addEventListener('change', (e) => {
  client.setForceOffline(e.target.checked);
  renderApiStatus();
  renderWireDialog();
});
document.getElementById('btn-reprobe').addEventListener('click', async () => {
  state.health = await client.probeHealth();
  renderApiStatus();
  renderWireDialog();
});
document.getElementById('btn-clear-log').addEventListener('click', () => {
  client.clearWireLog();
  renderWireDialog();
});

// Appeal controls
document.getElementById('appeal-target').addEventListener('change', (e) => {
  state.appealTargetId = e.target.value;
  if (state.appealCompetitorId === state.appealTargetId) state.appealCompetitorId = '';
  renderAppealTab();
});
document.getElementById('appeal-competitor').addEventListener('change', (e) => {
  state.appealCompetitorId = e.target.value || null;
  renderAppealTab();
});
['appeal-student-name', 'appeal-term', 'appeal-notes'].forEach((id) => {
  document.getElementById(id).addEventListener('input', renderAppealTab);
});
document.getElementById('btn-copy-appeal').addEventListener('click', async () => {
  const txt = getCurrentAppealText();
  try {
    await navigator.clipboard.writeText(txt);
    document.getElementById('appeal-status').textContent = 'Copied to clipboard';
    announce('Appeal letter copied to clipboard');
  } catch {
    document.getElementById('appeal-status').textContent = 'Select text to copy';
  }
});
document.getElementById('btn-dl-txt').addEventListener('click', () => {
  downloadBlob('financial-aid-appeal.txt', getCurrentAppealText(), 'text/plain;charset=utf-8');
});
document.getElementById('btn-dl-md').addEventListener('click', () => {
  downloadBlob('financial-aid-appeal.md', `# Financial Aid Appeal Letter\n\n${getCurrentAppealText()}\n`, 'text/markdown;charset=utf-8');
});

// Init
refreshAll();
(async () => {
  state.health = await client.probeHealth();
  renderApiStatus();
})();
