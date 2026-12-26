/**
 * Exact monthly compounding student-loan amortization, multi-year cost projection,
 * repayment strategy comparison (Standard 10-Yr, Extended 20-Yr, IDR/RAP estimate),
 * and 10-year post-graduation ROI / NPV engine.
 *
 * Pure deterministic JS — zero dependencies, shared between UI and Node unit tests.
 */

import { DEFAULT_ASSUMPTIONS } from './presets.js';

const FPL_2026_SINGLE = 15650;
const IDR_DISCRETIONARY_MULTIPLIER = 1.5;
const IDR_PAYMENT_SHARE = 0.1;

/**
 * Standard fixed-payment loan amortization formula.
 * Handles 0% APR and 0 principal cleanly.
 */
export function monthlyPayment(principal, annualRate, termMonths) {
  const P = Math.max(0, Number(principal) || 0);
  const n = Math.max(1, Math.round(Number(termMonths) || 1));
  const r = Math.max(0, Number(annualRate) || 0) / 12;
  if (P === 0) return 0;
  if (r === 0) return P / n;
  const factor = Math.pow(1 + r, n);
  return (P * r * factor) / (factor - 1);
}

/**
 * Simulate one loan tranche month-by-month with optional extra payment.
 * Returns balances array (year 0..maxYears), totalPaid, totalInterest, payoffMonths.
 */
export function simulateStandardLoan(principal, annualRate, termMonths, extraMonthly = 0) {
  const start = Math.max(0, Number(principal) || 0);
  const r = Math.max(0, Number(annualRate) || 0) / 12;
  const basePay = monthlyPayment(start, annualRate, termMonths);
  const targetPay = basePay + Math.max(0, Number(extraMonthly) || 0);

  let balance = start;
  let totalPaid = 0;
  let totalInterest = 0;
  let months = 0;
  const monthlyBalances = [start];
  const monthlyPayments = [];

  const maxMonths = Math.max(termMonths, 360);
  while (balance > 0.01 && months < maxMonths) {
    const interest = balance * r;
    const due = balance + interest;
    const payment = Math.min(due, targetPay > 0 ? targetPay : due);
    balance = Math.max(0, due - payment);
    totalInterest += interest;
    totalPaid += payment;
    months += 1;
    monthlyBalances.push(balance);
    monthlyPayments.push(payment);
  }

  return {
    baseMonthlyPayment: basePay,
    actualMonthlyStart: monthlyPayments[0] ?? 0,
    totalPaid,
    totalInterest,
    payoffMonths: months,
    monthlyBalances,
    monthlyPayments,
  };
}

/**
 * Compute in-school accrued balance at graduation using exact monthly compounding
 * on disbursed tranches at the start of each academic year.
 * - Subsidized loans accrue $0 interest while enrolled.
 * - Unsubsidized / PLUS / Private loans accrue monthly simple/compounding interest
 *   capitalized into principal at graduation.
 * - Origination fees are grossed into the disbursed principal (borrower owes fee + net proceeds).
 */
export function projectOffer(offer, rawAssumptions = {}) {
  const a = { ...DEFAULT_ASSUMPTIONS, ...rawAssumptions };
  const years = Math.max(1, Math.min(8, Math.round(offer.programYears || 4)));
  const isGrad = offer.degreeType === 'masters';
  const unsubApr = isGrad ? a.gradUnsubApr : a.unsubApr;
  const startingSalary = Math.max(15000, (offer.startingSalary || 65000) * (a.salaryMultiplier || 1));

  // Build per-year costs, grants, and loan borrowing with origination fees
  const yearly = [];
  let totalCOA = 0;
  let totalFreeGrants = 0;
  let totalNetPrice = 0;
  let totalFamilyOutOfPocket = 0;
  let totalWorkStudy = 0;
  let totalBorrowedPrincipal = 0; // cash disbursed to school
  let totalBalanceAtGrad = 0; // principal + origination fees + accrued unsub/plus/private interest
  let totalOriginationFees = 0;
  let totalInSchoolInterest = 0;

  // Separate tranches for exact repayment blending
  const tranches = [];
  const totalLetterLoans =
    offer.subsidizedLoans + offer.unsubsidizedLoans + offer.parentPlusLoans + offer.privateLoans;

  for (let y = 0; y < years; y += 1) {
    const infl = Math.pow(1 + a.tuitionInflationRate, y);
    const tuitionYear = (offer.tuition + offer.fees) * infl;
    const housingYear = offer.housing * infl;
    const indirectYear = offer.indirect * infl;
    const coaYear = tuitionYear + housingYear + indirectYear;

    const grantsYear = offer.recurringGrants + (y === 0 ? offer.oneTimeGrants : 0);
    const netPriceYear = Math.max(0, coaYear - grantsYear);

    const workYear = Math.min(netPriceYear, offer.workStudy);
    const remainingAfterWork = Math.max(0, netPriceYear - workYear);
    const familyYear = Math.min(remainingAfterWork, offer.familyContribution);
    const gapToBorrow = Math.max(0, remainingAfterWork - familyYear);

    // Allocate borrowing waterfall matching real federal limits
    // Undergrad Direct Sub annual limits: Y1 $3,500, Y2 $4,500, Y3+ $5,500
    // Grad students are ineligible for Direct Subsidized loans
    let left = gapToBorrow;
    const subCap = isGrad ? 0 : y === 0 ? 3500 : y === 1 ? 4500 : 5500;
    const unsubCap = isGrad ? 20500 : 2000;

    let subBorrow = 0;
    let unsubBorrow = 0;
    let plusBorrow = 0;
    let privateBorrow = 0;

    // Respect student's letter mix if PLUS vs Private is indicated
    const preferPrivate = offer.privateLoans > offer.parentPlusLoans;

    if (left > 0 && subCap > 0 && (offer.subsidizedLoans > 0 || totalLetterLoans === 0)) {
      subBorrow = Math.min(left, subCap);
      left -= subBorrow;
    }
    if (left > 0 && unsubCap > 0) {
      unsubBorrow = Math.min(left, unsubCap);
      left -= unsubBorrow;
    }
    if (left > 0) {
      if (preferPrivate) {
        privateBorrow = left;
      } else {
        plusBorrow = left;
      }
      left = 0;
    }

    const monthsUntilGrad = (years - y) * 12;

    const addTranche = (kind, netNeeded, apr, origFee, accruesInSchool) => {
      if (netNeeded <= 0) return { gross: 0, fee: 0, gradBal: 0, accrued: 0 };
      const gross = origFee > 0 ? netNeeded / (1 - origFee) : netNeeded;
      const fee = gross - netNeeded;
      // Exact monthly compounding during enrollment
      const gradBal = accruesInSchool ? gross * Math.pow(1 + apr / 12, monthsUntilGrad) : gross;
      const accrued = gradBal - gross;
      tranches.push({ kind, year: y, netNeeded, gross, fee, apr, accrued, gradBal });
      return { gross, fee, gradBal, accrued };
    };

    const sT = addTranche('subsidized', subBorrow, a.subApr, a.federalSubUnsubOriginationFee, false);
    const uT = addTranche('unsubsidized', unsubBorrow, unsubApr, a.federalSubUnsubOriginationFee, true);
    const plT = addTranche('plus', plusBorrow, a.plusApr, a.plusOriginationFee, true);
    const prT = addTranche('private', privateBorrow, a.privateApr, 0, true);

    const yearBorrowed = subBorrow + unsubBorrow + plusBorrow + privateBorrow;
    const yearFees = sT.fee + uT.fee + plT.fee + prT.fee;
    const yearAccrued = sT.accrued + uT.accrued + plT.accrued + prT.accrued;
    const yearGradBal = sT.gradBal + uT.gradBal + plT.gradBal + prT.gradBal;

    totalCOA += coaYear;
    totalFreeGrants += grantsYear;
    totalNetPrice += netPriceYear;
    totalWorkStudy += workYear;
    totalFamilyOutOfPocket += familyYear;
    totalBorrowedPrincipal += yearBorrowed;
    totalOriginationFees += yearFees;
    totalInSchoolInterest += yearAccrued;
    totalBalanceAtGrad += yearGradBal;

    yearly.push({
      year: y + 1,
      coa: Math.round(coaYear),
      tuitionAndFees: Math.round(tuitionYear),
      housing: Math.round(housingYear),
      indirect: Math.round(indirectYear),
      grants: Math.round(grantsYear),
      netPrice: Math.round(netPriceYear),
      workStudy: Math.round(workYear),
      familyOutOfPocket: Math.round(familyYear),
      borrowed: Math.round(yearBorrowed),
      subBorrow: Math.round(subBorrow),
      unsubBorrow: Math.round(unsubBorrow),
      plusBorrow: Math.round(plusBorrow),
      privateBorrow: Math.round(privateBorrow),
      originationFees: Math.round(yearFees),
      inSchoolInterest: Math.round(yearAccrued),
    });
  }

  // Weighted average APR at graduation
  const weightedApr =
    totalBalanceAtGrad > 0
      ? tranches.reduce((sum, t) => sum + t.gradBal * t.apr, 0) / totalBalanceAtGrad
      : a.subApr;

  // Compute all three repayment curves side-by-side
  const standard10 = simulateStandardLoan(totalBalanceAtGrad, weightedApr, 120, a.extraMonthlyPayment);
  const extended20 = simulateStandardLoan(totalBalanceAtGrad, weightedApr, 240, 0);
  const idr = simulateIdrPlan(
    totalBalanceAtGrad,
    weightedApr,
    startingSalary,
    a.salaryGrowthRate,
    isGrad ? 300 : 240,
  );

  const selectedRepayment =
    a.repaymentPlan === 'extended20' ? extended20 : a.repaymentPlan === 'idr' ? idr : standard10;

  // 10-year post-graduation ROI & NPV (compared against working baseline during & after college)
  const roiYears = 10;
  const yearlyROI = [];
  const opportunityCostInSchool = a.baselineNoDegreeSalary * years;
  const initialInvestment = totalFamilyOutOfPocket + opportunityCostInSchool;
  let cumulativeNetGain = -initialInvestment;
  let npv = -initialInvestment;
  let breakEvenYear = null;

  for (let yr = 1; yr <= roiYears; yr += 1) {
    const gradSalary = startingSalary * Math.pow(1 + a.salaryGrowthRate, yr - 1);
    const baseSalary = a.baselineNoDegreeSalary * Math.pow(1 + a.salaryGrowthRate, yr - 1);
    const startIdx = (yr - 1) * 12;
    const endIdx = yr * 12;
    const loanPaidYear = selectedRepayment.monthlyPayments
      .slice(startIdx, endIdx)
      .reduce((s, p) => s + p, 0);
    const endBalance =
      selectedRepayment.monthlyBalances[Math.min(endIdx, selectedRepayment.monthlyBalances.length - 1)] ?? 0;

    // Net advantage over working baseline during college + post-grad
    // Note: subtract opportunity cost only lightly? No — keep cashflow transparent:
    // Incremental earnings minus loan debt service vs baseline
    const annualAdvantage = gradSalary - baseSalary - loanPaidYear;
    const prevCumulative = cumulativeNetGain;
    cumulativeNetGain += annualAdvantage;

    if (breakEvenYear === null && prevCumulative < 0 && cumulativeNetGain >= 0) {
      const frac = -prevCumulative / Math.max(1, cumulativeNetGain - prevCumulative);
      breakEvenYear = Number((yr - 1 + frac).toFixed(1));
    }

    npv += annualAdvantage / Math.pow(1 + a.discountRate, yr);

    yearlyROI.push({
      year: yr,
      gradSalary: Math.round(gradSalary),
      loanPaidYear: Math.round(loanPaidYear),
      endBalance: Math.round(endBalance),
      cumulativeNetGain: Math.round(cumulativeNetGain),
      annualAdvantage: Math.round(annualAdvantage),
    });
  }

  // If cashflow was already positive in Year 0 (low family out-of-pocket & low loans)
  if (breakEvenYear === null && yearlyROI.length > 0 && yearlyROI[0].cumulativeNetGain >= 0) {
    breakEvenYear = totalFamilyOutOfPocket === 0 && totalBalanceAtGrad === 0 ? 0 : 0.5;
  }

  // Total 10-year student cash outlay (family cash + selected 10-yr loan payments + remaining balance at yr 10 if unpaid)
  const tenYearLoanPayments = yearlyROI.reduce((s, r) => s + r.loanPaidYear, 0);
  const debtToSalary = startingSalary > 0 ? totalBalanceAtGrad / startingSalary : 0;
  const stress =
    debtToSalary === 0
      ? { level: 'none', label: 'Debt-free', color: 'good' }
      : debtToSalary < 0.75
        ? { level: 'low', label: 'Manageable', color: 'good' }
        : debtToSalary <= 1.2
          ? { level: 'moderate', label: 'Stretched', color: 'warn' }
          : { level: 'high', label: 'High risk', color: 'danger' };

  // Build clean annual balance arrays (year 0 at grad through year 10) for SVG charting
  const sampleAnnual = (arr) =>
    Array.from({ length: 11 }, (_, yr) => Math.round(arr[Math.min(yr * 12, arr.length - 1)] ?? 0));

  return {
    years,
    isGrad,
    startingSalary: Math.round(startingSalary),
    weightedApr,
    totalCOA: Math.round(totalCOA),
    totalFreeGrants: Math.round(totalFreeGrants),
    totalNetPrice: Math.round(totalNetPrice),
    totalWorkStudy: Math.round(totalWorkStudy),
    totalFamilyOutOfPocket: Math.round(totalFamilyOutOfPocket),
    totalBorrowedPrincipal: Math.round(totalBorrowedPrincipal),
    totalOriginationFees: Math.round(totalOriginationFees),
    totalInSchoolInterest: Math.round(totalInSchoolInterest),
    totalBalanceAtGrad: Math.round(totalBalanceAtGrad),
    totalAllInCostSelected: Math.round(totalFamilyOutOfPocket + selectedRepayment.totalPaid),
    tenYearLoanPayments: Math.round(tenYearLoanPayments),
    debtToSalary: Number(debtToSalary.toFixed(2)),
    firstYearPaymentToIncome:
      startingSalary > 0
        ? Number((((selectedRepayment.actualMonthlyStart * 12) / startingSalary) * 100).toFixed(1))
        : 0,
    stress,
    initialInvestment: Math.round(initialInvestment),
    breakEvenYear,
    npv10Yr: Math.round(npv),
    yearly,
    tranches,
    repayment: {
      selectedPlan: a.repaymentPlan,
      standard10: {
        monthly: Math.round(standard10.actualMonthlyStart),
        totalPaid: Math.round(standard10.totalPaid),
        totalInterest: Math.round(standard10.totalInterest),
        payoffMonths: standard10.payoffMonths,
        annualBalances: sampleAnnual(standard10.monthlyBalances),
      },
      extended20: {
        monthly: Math.round(extended20.actualMonthlyStart),
        totalPaid: Math.round(extended20.totalPaid),
        totalInterest: Math.round(extended20.totalInterest),
        payoffMonths: extended20.payoffMonths,
        annualBalances: sampleAnnual(extended20.monthlyBalances),
      },
      idr: {
        monthly: Math.round(idr.actualMonthlyStart),
        totalPaid: Math.round(idr.totalPaid),
        totalInterest: Math.round(idr.totalInterest),
        forgiven: Math.round(idr.forgivenAmount),
        payoffMonths: idr.payoffMonths,
        annualBalances: sampleAnnual(idr.monthlyBalances),
      },
    },
    yearlyROI,
  };
}

/**
 * Income-driven repayment (10% of discretionary income above 150% FPL,
 * capped at standard 10-year monthly payment or forgiven after termMonths).
 */
export function simulateIdrPlan(principal, annualRate, startingSalary, salaryGrowthRate, termMonths = 240) {
  const start = Math.max(0, Number(principal) || 0);
  const r = Math.max(0, Number(annualRate) || 0) / 12;
  let balance = start;
  let totalPaid = 0;
  let totalInterest = 0;
  let months = 0;
  const monthlyBalances = [start];
  const monthlyPayments = [];

  if (start === 0) {
    return {
      actualMonthlyStart: 0,
      totalPaid: 0,
      totalInterest: 0,
      forgivenAmount: 0,
      payoffMonths: 0,
      monthlyBalances: [0],
      monthlyPayments: [],
    };
  }

  while (balance > 0.01 && months < termMonths) {
    const yr = Math.floor(months / 12);
    const salary = startingSalary * Math.pow(1 + salaryGrowthRate, yr);
    const fpl = FPL_2026_SINGLE * Math.pow(1.025, yr);
    const discretionary = Math.max(0, salary - fpl * IDR_DISCRETIONARY_MULTIPLIER);
    const scheduled = (discretionary * IDR_PAYMENT_SHARE) / 12;

    const interest = balance * r;
    const due = balance + interest;
    const payment = Math.min(due, Math.max(0, scheduled));
    balance = Math.max(0, due - payment);
    totalInterest += interest;
    totalPaid += payment;
    months += 1;
    monthlyBalances.push(balance);
    monthlyPayments.push(payment);
  }

  const forgivenAmount = balance > 0.01 ? balance : 0;

  return {
    actualMonthlyStart: monthlyPayments[0] ?? 0,
    totalPaid,
    totalInterest,
    forgivenAmount,
    payoffMonths: months,
    monthlyBalances,
    monthlyPayments,
  };
}
