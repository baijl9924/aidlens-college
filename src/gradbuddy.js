/**
 * Transparent connector for the live GradBuddy Partner Plan API (OpenAPI 3.1).
 * Docs: https://uat.gradbuddy.io/developers
 * Live endpoint: https://plan.gradbuddy.io (CORS *, no API key required)
 *
 * Automatically falls back to AidLens's local deterministic engine when offline
 * or when forced into offline mode, always marking data provenance honestly.
 */

import { projectOffer } from './finance.js';

export const GRADBUDDY_BASE_URL = 'https://plan.gradbuddy.io';
export const GRADBUDDY_DOCS_URL = 'https://uat.gradbuddy.io/developers';
export const GRADBUDDY_PARTNER_ID = 'aidlens-college';

const MAX_LOG_ENTRIES = 25;

export function createGradBuddyClient(options = {}) {
  const baseUrl = (options.baseUrl || GRADBUDDY_BASE_URL).replace(/\/$/, '');
  const fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? 18000;
  let forceOffline = Boolean(options.forceOffline);
  const wireLog = [];

  function pushLog(entry) {
    wireLog.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (wireLog.length > MAX_LOG_ENTRIES) wireLog.length = MAX_LOG_ENTRIES;
  }

  async function requestJson(method, path, body) {
    if (forceOffline) {
      const err = new Error('Offline mode enabled by user');
      err.code = 'OFFLINE_FORCED';
      throw err;
    }
    if (typeof fetchImpl !== 'function') {
      const err = new Error('Fetch API unavailable in this environment');
      err.code = 'NO_FETCH';
      throw err;
    }

    const url = `${baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const t0 = Date.now();

    try {
      const res = await fetchImpl(url, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const elapsedMs = Date.now() - t0;
      let json = null;
      const text = await res.text();
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { raw: text.slice(0, 500) };
      }

      pushLog({
        method,
        path,
        status: res.status,
        ok: res.ok,
        elapsedMs,
        source: 'live',
        requestPreview: body ? truncatePreview(body) : null,
        responsePreview: truncatePreview(summarizeResponse(path, json)),
      });

      if (!res.ok) {
        const msg = json?.error || `GradBuddy API returned HTTP ${res.status}`;
        const err = new Error(msg);
        err.status = res.status;
        err.field = json?.field;
        throw err;
      }
      return json;
    } catch (err) {
      if (err.code !== 'OFFLINE_FORCED' && !err.status) {
        pushLog({
          method,
          path,
          status: 0,
          ok: false,
          elapsedMs: Date.now() - t0,
          source: 'error',
          error: err.name === 'AbortError' ? `Request timed out after ${timeoutMs}ms` : err.message,
          requestPreview: body ? truncatePreview(body) : null,
          responsePreview: null,
        });
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Build schema-compliant POST /v1/plan payload using exact decoded offer data.
   * Never includes family_income when fill_defaults is false (enforced by API).
   */
  function buildExactPlanPayload(offer, assumptions = {}, repaymentPlan = 'standard') {
    const isGrad = offer.degreeType === 'masters';
    const scholarships = [];
    if (offer.recurringGrants > 0) {
      scholarships.push({
        name: 'Recurring Grants & Scholarships',
        amount: Math.round(offer.recurringGrants),
        is_recurring: true,
      });
    }
    if (offer.oneTimeGrants > 0) {
      scholarships.push({
        name: 'One-Time Year-1 Award',
        amount: Math.round(offer.oneTimeGrants),
        is_recurring: false,
      });
    }

    const mappedPlan =
      repaymentPlan === 'rap' || repaymentPlan === 'rap_forgiveness'
        ? repaymentPlan
        : 'standard';

    const person = {
      college: offer.ipedsId || offer.shortName,
      major: offer.major || 'Computer Science',
      degree_type: offer.degreeType === 'masters' ? 'masters' : 'bachelors',
      state: (offer.homeState || 'MN').toUpperCase().slice(0, 2),
      graduation_time: Math.max(1, Math.min(8, Math.round(offer.programYears || 4))),
      starting_income: Math.max(15000, Math.round((offer.startingSalary || 78000) * (assumptions.salaryMultiplier || 1))),
      income_appreciation: clamp(assumptions.salaryGrowthRate ?? 0.03, 0, 0.15),
      tuition: Math.max(0, Math.round((offer.tuition || 0) + (offer.fees || 0))),
      room_and_board: Math.max(0, Math.round(offer.housing || 0)),
      other_expenses: Math.max(0, Math.round(offer.indirect || 0)),
      tuition_increase_rate: clamp(assumptions.tuitionInflationRate ?? 0.03, 0, 0.15),
      parent_contribution: Math.max(0, Math.round(offer.familyContribution || 0)),
      student_employment_contribution: Math.max(0, Math.round(offer.workStudy || 0)),
      show_federal_loans: true,
      subsidized_loan_eligible: !isGrad && (offer.subsidizedLoans > 0 || offer.totalLoans === 0),
      show_private_loans: true,
      federal_subsidized_rate: clamp(assumptions.subApr ?? 0.0652, 0, 0.2),
      federal_unsubsidized_rate: clamp(isGrad ? assumptions.gradUnsubApr ?? 0.0808 : assumptions.unsubApr ?? 0.0652, 0, 0.2),
      federal_repayment_plan: mappedPlan,
      max_dti: 0.15,
      show_parent_plus: !isGrad && offer.parentPlusLoans > 0,
      parent_plus_rate: clamp(assumptions.plusApr ?? 0.0907, 0, 0.2),
      minimum_payment_only: false,
      scholarships,
      loan_offers: [
        {
          provider_name: 'Private Loan Benchmark',
          rate: clamp(assumptions.privateApr ?? 0.079, 0, 0.2),
          term_years: 10,
        },
      ],
      preexisting_debt: [],
    };

    return {
      partner: GRADBUDDY_PARTNER_ID,
      fill_defaults: false,
      person,
    };
  }

  /**
   * Build schema-compliant POST /v1/plan payload asking GradBuddy to estimate
   * Pell + state + institutional grant aid for the student's pre-tax family income.
   */
  function buildBenchmarkPayload(offer, familyIncome, state) {
    const cleanIncome = Math.max(0, Math.round(Number(familyIncome) || 0));
    const person = {
      college: offer.ipedsId || offer.shortName,
      major: offer.major || 'Computer Science',
      degree_type: offer.degreeType === 'masters' ? 'masters' : 'bachelors',
      state: (state || offer.homeState || 'MN').toUpperCase().slice(0, 2),
      family_income: cleanIncome,
    };
    return {
      partner: GRADBUDDY_PARTNER_ID,
      person,
    };
  }

  async function probeHealth() {
    try {
      const data = await requestJson('GET', '/health');
      return {
        live: Boolean(data?.ok),
        engine: data?.engine || 'unknown',
        version: data?.version || 'unknown',
        signed: Boolean(data?.signed),
        linkOrigin: data?.link_origin || null,
        raw: data,
      };
    } catch (err) {
      return {
        live: false,
        engine: 'local-fallback',
        version: 'offline',
        signed: false,
        error: err.message,
      };
    }
  }

  async function fetchMajorPay(ipedsId, degreeType = 'bachelors', targetMajor = 'Computer Science') {
    if (!ipedsId) return null;
    const data = await requestJson(
      'GET',
      `/v1/colleges/${encodeURIComponent(ipedsId)}/majors?degree_type=${encodeURIComponent(degreeType)}`,
    );
    const list = Array.isArray(data?.majors) ? data.majors : [];
    const exact = list.find((m) => m.name?.toLowerCase() === targetMajor.toLowerCase());
    const partial = list.find((m) => m.name?.toLowerCase().includes('computer science'));
    return exact || partial || list[0] || null;
  }

  async function optimizeOffer(offer, assumptions = {}, repaymentPlan = 'standard') {
    const payload = buildExactPlanPayload(offer, assumptions, repaymentPlan);
    try {
      const data = await requestJson('POST', '/v1/plan', payload);
      return normalizeLivePlanResponse(data, offer, payload);
    } catch (err) {
      const fallback = buildOfflineFallbackPlan(offer, assumptions, err.message, payload);
      pushLog({
        method: 'LOCAL',
        path: 'finance.js fallback',
        status: 200,
        ok: true,
        elapsedMs: 1,
        source: 'fallback',
        reason: err.message,
        requestPreview: truncatePreview({ offer: offer.shortName, repaymentPlan }),
        responsePreview: truncatePreview({
          totalBorrowed: fallback.totalBorrowed,
          optimizedTotalCost: fallback.optimizedTotalCost,
        }),
      });
      return fallback;
    }
  }

  async function benchmarkAid(offer, familyIncome, state) {
    const payload = buildBenchmarkPayload(offer, familyIncome, state);
    try {
      const data = await requestJson('POST', '/v1/plan', payload);
      const estimatedGrants = (data.person?.scholarships || []).reduce(
        (sum, s) => sum + (Number(s.amount) || 0),
        0,
      );
      const offerGrants = offer.freeGrants || 0;
      const shortfall = Math.round(estimatedGrants - offerGrants);
      return {
        source: 'live',
        offerId: offer.id,
        schoolName: data.context?.college_name || offer.shortName,
        familyIncome: Math.round(Number(familyIncome) || 0),
        state: (state || offer.homeState || 'MN').toUpperCase(),
        freeTuitionFlag: data.context?.free_tuition || null,
        estimatedAnnualGrants: Math.round(estimatedGrants),
        offerAnnualGrants: Math.round(offerGrants),
        shortfall,
        estimatedTuition: Math.round(data.person?.tuition ?? offer.tuition),
        estimatedHousing: Math.round(data.person?.room_and_board ?? offer.housing),
        projectedSalary: Math.round(data.person?.starting_income ?? offer.startingSalary),
        scholarships: data.person?.scholarships || [],
        linkUrl: data.link?.url || null,
        explanation: data.explanation || null,
      };
    } catch (err) {
      // Honest offline benchmark estimate (uses federal Pell approximation, clearly flagged)
      const income = Math.max(0, Number(familyIncome) || 0);
      const isGrad = offer.degreeType === 'masters';
      const pellEst = isGrad ? 0 : Math.max(0, Math.min(7395, Math.round(7395 - Math.max(0, income - 32000) * 0.14)));
      const instEst = isGrad
        ? Math.round(offer.recurringGrants)
        : offer.tuition > 45000 && income < 120000
          ? Math.round(offer.tuition * 0.45)
          : Math.round(offer.tuition * 0.18);
      const estTotal = pellEst + instEst;
      return {
        source: 'fallback',
        fallbackReason: err.message,
        offerId: offer.id,
        schoolName: offer.shortName,
        familyIncome: income,
        state: (state || offer.homeState || 'MN').toUpperCase(),
        freeTuitionFlag: null,
        estimatedAnnualGrants: estTotal,
        offerAnnualGrants: Math.round(offer.freeGrants || 0),
        shortfall: Math.round(estTotal - (offer.freeGrants || 0)),
        estimatedTuition: offer.tuition,
        estimatedHousing: offer.housing,
        projectedSalary: offer.startingSalary,
        scholarships: [
          ...(pellEst > 0 ? [{ name: 'Estimated Pell Grant (Offline)', amount: pellEst, is_recurring: true }] : []),
          { name: 'Estimated Institutional Grant (Offline)', amount: instEst, is_recurring: true },
        ],
        linkUrl: null,
        explanation: {
          kind: 'fallback',
          title: `Offline aid benchmark for $${income.toLocaleString('en-US')} income`,
          lead: `Estimated using simplified federal Pell + institutional heuristics because live GradBuddy API was unavailable (${err.message}).`,
          details: [],
        },
      };
    }
  }

  return {
    baseUrl,
    probeHealth,
    fetchMajorPay,
    optimizeOffer,
    benchmarkAid,
    buildExactPlanPayload,
    buildBenchmarkPayload,
    getWireLog: () => [...wireLog],
    clearWireLog: () => {
      wireLog.length = 0;
    },
    setForceOffline: (v) => {
      forceOffline = Boolean(v);
    },
    isForceOffline: () => forceOffline,
  };
}

function normalizeLivePlanResponse(data, offer, payload) {
  const result = data?.result || data?.outcome?.result || {};
  const minimum = data?.minimum || {};
  const lowestFixed = data?.lowest_fixed_payment || {};
  const headline = data?.headline || {};
  const breakdownLoans = headline?.breakdown?.loans || [];
  const collegeYears = headline?.breakdown?.college_years || [];

  const totalBorrowed = Math.round(result.total_borrowed ?? headline.total_borrowed ?? 0);
  const optimizedTotalCost = Math.round(result.total_cost ?? 0);
  const minimumTotalCost = Math.round(minimum.total_cost ?? optimizedTotalCost);
  const savingsVsMinimum = Math.max(0, minimumTotalCost - optimizedTotalCost);

  const strategyEntries = Object.values(result.borrowing_strategy || {}).filter(
    (entry) => entry && Number(entry.amount) > 0,
  );

  return {
    source: 'live',
    engine: data?.engine || 'highs-wasm',
    version: data?.version || null,
    provenOptimal: Boolean(result.proven_optimal),
    offerId: offer.id,
    schoolName: data?.context?.college_name || offer.shortName,
    totalBorrowed,
    optimizedTotalCost,
    minimumTotalCost,
    savingsVsMinimum,
    monthlyPaymentStart: Math.round(headline.monthly_payment ?? lowestFixed.monthly_payment ?? 0),
    lowestFixedMonthly: Math.round(lowestFixed.monthly_payment ?? 0),
    lowestFixedSharePct:
      typeof lowestFixed.share_of_salary === 'number'
        ? Number((lowestFixed.share_of_salary * 100).toFixed(1))
        : null,
    repaymentMonths: headline.repayment_months ?? null,
    incomeSharePct: headline.income_share_pct ?? null,
    explanation: data?.explanation || { title: 'Optimized borrowing plan', lead: '', details: [] },
    linkUrl: data?.link?.url || null,
    linkNote: data?.link?.note || null,
    partnerNote: data?.partner_note || null,
    loans: breakdownLoans,
    collegeYears,
    strategyEntries,
    solver: data?.solver || null,
    requestPayload: payload,
    fallbackReason: null,
  };
}

export function buildOfflineFallbackPlan(offer, assumptions = {}, reason = 'Offline mode', payload = null) {
  const proj = projectOffer(offer, { ...assumptions, repaymentPlan: 'standard' });
  const accel = projectOffer(offer, {
    ...assumptions,
    repaymentPlan: 'standard',
    extraMonthlyPayment: Math.max(150, Math.round(proj.repayment.standard10.monthly * 0.2)),
  });

  const sumBy = (key) => proj.yearly.reduce((s, y) => s + (y[key] || 0), 0);
  const loans = [
    { name: 'Federal, subsidized', borrowed: sumBy('subBorrow') },
    { name: 'Federal, unsubsidized', borrowed: sumBy('unsubBorrow') },
    { name: offer.degreeType === 'masters' ? 'Grad PLUS' : 'Parent PLUS', borrowed: sumBy('plusBorrow') },
    { name: 'Private loans', borrowed: sumBy('privateBorrow') },
  ].filter((l) => l.borrowed > 0);

  const minimumTotalCost = proj.repayment.standard10.totalPaid;
  const optimizedTotalCost = accel.repayment.standard10.totalPaid;
  const savingsVsMinimum = Math.max(0, minimumTotalCost - optimizedTotalCost);

  return {
    source: 'fallback',
    engine: 'aidlens-local-engine',
    version: '1.0.0',
    provenOptimal: false,
    offerId: offer.id,
    schoolName: offer.shortName,
    totalBorrowed: proj.totalBorrowedPrincipal,
    optimizedTotalCost,
    minimumTotalCost,
    savingsVsMinimum,
    monthlyPaymentStart: accel.repayment.standard10.monthly,
    lowestFixedMonthly: proj.repayment.standard10.monthly,
    lowestFixedSharePct:
      proj.startingSalary > 0
        ? Number((((proj.repayment.standard10.monthly * 12) / proj.startingSalary) * 100).toFixed(1))
        : null,
    repaymentMonths: accel.repayment.standard10.payoffMonths,
    incomeSharePct: null,
    explanation: {
      kind: 'fallback',
      title: `Local fallback: Borrow $${proj.totalBorrowedPrincipal.toLocaleString('en-US')}. Pay $${optimizedTotalCost.toLocaleString('en-US')} accelerated.`,
      lead: `Live GradBuddy highs-wasm solver was unavailable (${reason}). Showing local exact monthly-compounding fallback comparing standard 10-year vs +20% accelerated payoff.`,
      details: [
        `Standard 10-year repayment costs $${minimumTotalCost.toLocaleString('en-US')} total ($${proj.repayment.standard10.monthly.toLocaleString('en-US')}/mo).`,
        `Adding +20% monthly saves $${savingsVsMinimum.toLocaleString('en-US')} and finishes ${Math.max(0, 120 - accel.repayment.standard10.payoffMonths)} months early.`,
      ],
    },
    linkUrl: null,
    linkNote: null,
    partnerNote: null,
    loans,
    collegeYears: proj.yearly.map((y) => ({
      cost: y.coa,
      tuition: y.tuitionAndFees,
      housing: y.housing,
      other: y.indirect,
      grants: y.grants,
      price: y.netPrice,
      family: y.familyOutOfPocket,
      work: y.workStudy,
      borrowed: y.borrowed,
    })),
    strategyEntries: [],
    solver: { timed_out: false, exhaustive: false },
    requestPayload: payload,
    fallbackReason: reason,
  };
}

function summarizeResponse(path, json) {
  if (!json || typeof json !== 'object') return json;
  if (path === '/health') return json;
  if (path.includes('/majors')) {
    return { count: json.majors?.length || 0, sample: json.majors?.slice(0, 2) || [] };
  }
  if (path === '/v1/plan') {
    return {
      engine: json.engine,
      version: json.version,
      college: json.context?.college_name,
      free_tuition: json.context?.free_tuition,
      total_borrowed: json.result?.total_borrowed ?? json.headline?.total_borrowed,
      total_cost: json.result?.total_cost,
      minimum_total_cost: json.minimum?.total_cost,
      explanation_title: json.explanation?.title,
      signed_link: json.link?.url ? `${json.link.url.slice(0, 72)}...` : null,
    };
  }
  return json;
}

function truncatePreview(obj) {
  try {
    const str = JSON.stringify(obj, null, 2);
    return str.length > 1400 ? `${str.slice(0, 1400)}\n... (truncated)` : str;
  } catch {
    return String(obj);
  }
}

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
