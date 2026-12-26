import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRESET_OFFERS } from '../src/presets.js';
import { parseOfferLetter, normalizeOffer } from '../src/parser.js';
import { monthlyPayment, simulateStandardLoan, simulateIdrPlan, projectOffer } from '../src/finance.js';
import { createGradBuddyClient, GRADBUDDY_PARTNER_ID } from '../src/gradbuddy.js';
import { generateAppealLetter, buildExportBundle } from '../src/appeal.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Parser decodes UMN clean letter accurately', () => {
  const umn = PRESET_OFFERS.find((p) => p.id === 'umn');
  const parsed = parseOfferLetter(umn.rawText, {
    id: umn.id,
    shortName: umn.shortName,
    ipedsId: umn.ipedsId,
    programYears: umn.programYears,
  });
  assert.equal(parsed.tuition, 17464);
  assert.equal(parsed.housing, 13500);
  assert.equal(parsed.indirect, 3200);
  assert.equal(parsed.totalCOA, 34164);
  assert.equal(parsed.recurringGrants, 12000);
  assert.equal(parsed.oneTimeGrants, 1500);
  assert.equal(parsed.freeGrants, 13500);
  assert.equal(parsed.workStudy, 2500);
  assert.equal(parsed.subsidizedLoans, 3500);
  assert.equal(parsed.unsubsidizedLoans, 2000);
  assert.equal(parsed.trueNetPrice, 20664);
  assert.equal(parsed.disguisedAid, 0);
  assert.ok(['A', 'B'].includes(parsed.transparencyGrade));
});

test('Parser exposes Boston University disguised PLUS & loan bundling trap', () => {
  const bu = PRESET_OFFERS.find((p) => p.id === 'bu');
  const parsed = parseOfferLetter(bu.rawText, { id: bu.id, shortName: bu.shortName });
  assert.equal(parsed.tuition, 75944);
  assert.equal(parsed.fees, 1250);
  assert.equal(parsed.housing, 21211);
  assert.equal(parsed.freeGrants, 30000);
  assert.equal(parsed.claimedAidTotal, 78905);
  assert.equal(parsed.parentPlusLoans, 40405);
  assert.equal(parsed.disguisedAid, 48905);
  assert.equal(parsed.trapPercent, 62);
  assert.equal(parsed.trueNetPrice, 68405);
  assert.ok(['D', 'F'].includes(parsed.transparencyGrade));
  assert.ok(parsed.traps.some((t) => t.id === 'disguised_loans'));
  assert.ok(parsed.traps.some((t) => t.id === 'plus_loan'));
  assert.ok(parsed.traps.some((t) => t.id === 'missing_indirect'));
  assert.ok(parsed.traps.some((t) => t.id === 'net_price_gap'));
});

test('Parser doubles per-semester line items on UMich offer', () => {
  const umich = PRESET_OFFERS.find((p) => p.id === 'umich');
  const parsed = parseOfferLetter(umich.rawText, { id: umich.id, shortName: umich.shortName });
  assert.equal(parsed.tuition, 61800);
  assert.equal(parsed.housing, 15200);
  assert.equal(parsed.indirect, 2900);
  assert.equal(parsed.semesterLinesConverted, 3);
  assert.equal(parsed.oneTimeGrants, 4500);
  assert.equal(parsed.recurringGrants, 12000);
  assert.equal(parsed.privateLoans, 7500);
  assert.equal(parsed.trueNetPrice, 63400);
  assert.ok(parsed.traps.some((t) => t.id === 'semester_converted'));
  assert.ok(parsed.traps.some((t) => t.id === 'one_time_grant'));
});

test('Parser detects graduate masters 2-year degree on CMU MS offer', () => {
  const cmu = PRESET_OFFERS.find((p) => p.id === 'cmu_ms');
  const parsed = parseOfferLetter(cmu.rawText, { id: cmu.id });
  assert.equal(parsed.degreeType, 'masters');
  assert.equal(parsed.programYears, 2);
  assert.equal(parsed.freeGrants, 18000);
  assert.equal(parsed.unsubsidizedLoans, 20500);
  assert.equal(parsed.parentPlusLoans, 27953);
  assert.equal(parsed.disguisedAid, 48453);
});

test('Parser handles empty/minimal input without NaN or throwing', () => {
  const parsed = parseOfferLetter('Mystery College\nTuition: $10,000\n');
  assert.equal(parsed.totalCOA, 10000);
  assert.equal(parsed.freeGrants, 0);
  assert.equal(parsed.trueNetPrice, 10000);
  assert.equal(Number.isNaN(parsed.transparencyScore), false);
});

test('Finance: monthlyPayment matches standard textbook formula and handles 0%', () => {
  assert.equal(monthlyPayment(0, 0.065, 120), 0);
  assert.equal(monthlyPayment(12000, 0, 120), 100);
  const p = monthlyPayment(30000, 0.06, 120);
  assert.ok(Math.abs(p - 333.06) < 0.02, `expected ~333.06, got ${p}`);
});

test('Finance: simulateStandardLoan reduces interest with extra monthly payment', () => {
  const base = simulateStandardLoan(40000, 0.07, 120, 0);
  const accel = simulateStandardLoan(40000, 0.07, 120, 200);
  assert.ok(accel.totalInterest < base.totalInterest);
  assert.ok(accel.payoffMonths < base.payoffMonths);
  assert.equal(Math.round(base.monthlyBalances.at(-1)), 0);
});

test('Finance: simulateIdrPlan handles zero debt and realistic income cap', () => {
  const zero = simulateIdrPlan(0, 0.065, 60000, 0.03, 240);
  assert.equal(zero.totalPaid, 0);
  assert.equal(zero.forgivenAmount, 0);
  const high = simulateIdrPlan(180000, 0.08, 48000, 0.02, 240);
  assert.ok(high.forgivenAmount > 0, 'expected forgiveness on high debt / low salary');
  assert.ok(high.actualMonthlyStart < 250);
});

test('Finance: projectOffer keeps subsidized in-school interest zero and accrues unsub/PLUS', () => {
  const cleanSubOnly = normalizeOffer({
    id: 'sub-only',
    shortName: 'Sub Test',
    degreeType: 'bachelors',
    programYears: 4,
    tuition: 10000,
    housing: 0,
    indirect: 0,
    recurringGrants: 6500,
    familyContribution: 0,
    workStudy: 0,
    subsidizedLoans: 3500,
    startingSalary: 80000,
  });
  const pSub = projectOffer(cleanSubOnly);
  assert.equal(pSub.totalInSchoolInterest, 0);
  assert.ok(pSub.totalOriginationFees > 0);
  assert.equal(pSub.stress.level, 'low');

  const heavyPlus = normalizeOffer({
    id: 'plus-heavy',
    shortName: 'PLUS Test',
    degreeType: 'bachelors',
    programYears: 4,
    tuition: 70000,
    housing: 15000,
    indirect: 3000,
    recurringGrants: 10000,
    familyContribution: 0,
    workStudy: 0,
    parentPlusLoans: 65000,
    startingSalary: 70000,
  });
  const pPlus = projectOffer(heavyPlus);
  assert.ok(pPlus.totalInSchoolInterest > 30000);
  assert.ok(pPlus.totalOriginationFees > 8000);
  assert.equal(pPlus.stress.level, 'high');
});

test('GradBuddy client builds schema-accurate payloads (no home_state, no family_income when fill_defaults=false)', () => {
  const bu = PRESET_OFFERS.find((p) => p.id === 'bu');
  const offer = parseOfferLetter(bu.rawText, {
    id: bu.id,
    shortName: bu.shortName,
    ipedsId: bu.ipedsId,
    homeState: bu.homeState,
    major: bu.major,
    degreeType: bu.degreeType,
    startingSalary: bu.startingSalary,
  });
  const client = createGradBuddyClient();
  const exact = client.buildExactPlanPayload(offer, { tuitionInflationRate: 0.03 }, 'rap');
  assert.equal(exact.partner, GRADBUDDY_PARTNER_ID);
  assert.equal(exact.fill_defaults, false);
  assert.equal(exact.person.state, 'CA');
  assert.equal('home_state' in exact.person, false);
  assert.equal('family_income' in exact.person, false);
  assert.equal(exact.person.federal_repayment_plan, 'rap');
  assert.ok(Array.isArray(exact.person.scholarships) && exact.person.scholarships.length > 0);

  const bench = client.buildBenchmarkPayload(offer, 75000, 'ca');
  assert.equal(bench.partner, GRADBUDDY_PARTNER_ID);
  assert.equal(bench.person.state, 'CA');
  assert.equal(bench.person.family_income, 75000);
});

test('GradBuddy client parses live response and falls back cleanly on network failure', async () => {
  const umn = PRESET_OFFERS.find((p) => p.id === 'umn');
  const offer = parseOfferLetter(umn.rawText, { id: umn.id, shortName: umn.shortName, ipedsId: umn.ipedsId });

  const mockLive = createGradBuddyClient({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          engine: 'highs-wasm',
          version: '2026.11.09',
          context: { college_name: 'University of Minnesota-Twin Cities' },
          result: { total_borrowed: 75349, total_cost: 109994, proven_optimal: true, borrowing_strategy: {} },
          minimum: { total_cost: 130251 },
          lowest_fixed_payment: { monthly_payment: 962, share_of_salary: 0.107 },
          headline: { monthly_payment: 1351, repayment_months: 76, breakdown: { loans: [] } },
          explanation: { title: 'Test live plan', lead: 'Lead text', details: [] },
          link: { url: 'https://uat.gradbuddy.io/undergrad-planner?plan=abc&sig=xyz' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });
  const liveRes = await mockLive.optimizeOffer(offer);
  assert.equal(liveRes.source, 'live');
  assert.equal(liveRes.savingsVsMinimum, 20257);
  assert.equal(mockLive.getWireLog().length, 1);

  const mockFail = createGradBuddyClient({
    fetchImpl: async () => {
      throw new Error('Network unreachable');
    },
  });
  const fbRes = await mockFail.optimizeOffer(offer);
  assert.equal(fbRes.source, 'fallback');
  assert.ok(fbRes.totalBorrowed >= 0);
  assert.ok(mockFail.getWireLog().some((e) => e.source === 'fallback'));
});

test('Appeal generator computes gap and excludes typographic dashes / NaN', () => {
  const umn = PRESET_OFFERS[0];
  const bu = PRESET_OFFERS[1];
  const oUmn = parseOfferLetter(umn.rawText, { id: umn.id, shortName: umn.shortName, startingSalary: umn.startingSalary });
  const oBu = parseOfferLetter(bu.rawText, { id: bu.id, shortName: bu.shortName, startingSalary: bu.startingSalary });
  const letter = generateAppealLetter({
    targetOffer: oBu,
    competitorOffer: oUmn,
    targetProj: projectOffer(oBu),
    competitorProj: projectOffer(oUmn),
    benchmark: { offerId: oBu.id, estimatedAnnualGrants: 50000, familyIncome: 75000, shortfall: 20000 },
    studentName: 'Alex Rivera',
  });
  assert.ok(letter.includes('$47,741'), 'should cite exact annual net-price gap ($68,405 - $20,664)');
  assert.ok(letter.includes('$20,000'), 'should cite GradBuddy benchmark shortfall');
  assert.equal(/[—–]/.test(letter), false);
  assert.equal(/undefined|NaN/.test(letter), false);

  const bundle = buildExportBundle({
    offers: [oUmn, oBu],
    projections: { [oUmn.id]: projectOffer(oUmn), [oBu.id]: projectOffer(oBu) },
    assumptions: {},
    gradBuddyResults: {},
    benchmark: null,
    appealText: letter,
  });
  assert.equal(bundle.offers.length, 2);
});

test('Static security hygiene: zero innerHTML sinks, eval, or external font/JS CDNs', () => {
  const files = ['index.html', 'styles.css', 'src/app.js', 'src/charts.js', 'src/parser.js', 'src/finance.js', 'src/gradbuddy.js', 'src/appeal.js', 'src/presets.js'];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(|\beval\(|new Function\(/.test(content), false, `unsafe DOM/JS sink in ${rel}`);
    assert.equal(/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/.test(content), false, `external CDN found in ${rel}`);
  }
});
