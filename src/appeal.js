/**
 * Concrete, numbers-backed financial aid appeal letter generator and export formatter.
 * Plain direct prose without AI filler or typographic dashes.
 */

const fmtUsd = (n) => `$${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

export function generateAppealLetter({
  targetOffer,
  competitorOffer,
  targetProj,
  competitorProj,
  benchmark = null,
  studentName = 'Alex Rivera',
  termLabel = '2026-2027 Academic Year',
  specialCircumstance = '',
}) {
  if (!targetOffer) return '';

  const annualGap = competitorOffer ? targetOffer.trueNetPrice - competitorOffer.trueNetPrice : 0;
  const totalGap =
    competitorOffer && targetProj && competitorProj
      ? targetProj.totalNetPrice - competitorProj.totalNetPrice
      : annualGap * targetOffer.programYears;

  const hasBetterCompetitor = Boolean(competitorOffer && competitorOffer.id !== targetOffer.id && annualGap > 0);
  const benchmarkShortfall =
    benchmark && benchmark.offerId === targetOffer.id && benchmark.shortfall > 500
      ? benchmark.shortfall
      : 0;

  const suggestedAsk = Math.max(
    0,
    hasBetterCompetitor
      ? Math.round(annualGap / 500) * 500
      : benchmarkShortfall > 0
        ? Math.round(benchmarkShortfall / 500) * 500
        : Math.max(2500, Math.round(targetOffer.parentPlusLoans / 500) * 500),
  );

  const lines = [
    `Subject: Financial Aid Reconsideration Request - ${studentName} (${termLabel})`,
    '',
    `Dear Office of Financial Aid at ${targetOffer.shortName},`,
    '',
    `Thank you for admitting me to the ${targetOffer.degreeType === 'masters' ? 'graduate' : 'undergraduate'} ${targetOffer.major} program for the ${termLabel}. ${targetOffer.shortName} is my top choice, and I am writing to respectfully request a review of my financial aid package before making my enrollment deposit.`,
    '',
    `After separating gift aid (grants and scholarships that do not require repayment) from federal loans, PLUS loans, and work-study, here is the true annual cost breakdown from my current award letter:`,
    '',
    `- Annual Cost of Attendance: ${fmtUsd(targetOffer.totalCOA)} (Tuition & Fees ${fmtUsd(targetOffer.tuition + targetOffer.fees)}, Housing & Meals ${fmtUsd(targetOffer.housing)}, Books/Indirect ${fmtUsd(targetOffer.indirect)})`,
    `- Renewable Gift Aid: ${fmtUsd(targetOffer.recurringGrants)} per year`,
  ];

  if (targetOffer.oneTimeGrants > 0) {
    lines.push(
      `- One-Time First-Year Award: ${fmtUsd(targetOffer.oneTimeGrants)} (non-renewable; raises Years 2-${targetOffer.programYears} net price)`,
    );
  }

  lines.push(`- True Year-1 Net Price (COA minus gift aid): ${fmtUsd(targetOffer.trueNetPrice)}`);

  if (targetOffer.disguisedAid > 0) {
    lines.push(
      `- Note on loans/work-study: ${fmtUsd(targetOffer.disguisedAid)} of my package consists of repayable loans or earned work-study rather than upfront tuition reduction.`,
    );
  }

  if (hasBetterCompetitor) {
    lines.push(
      '',
      `I have also received a competing offer from ${competitorOffer.shortName} for the same ${targetOffer.major} degree with a true annual net price of ${fmtUsd(competitorOffer.trueNetPrice)} (${fmtUsd(competitorOffer.freeGrants)} in gift aid against ${fmtUsd(competitorOffer.totalCOA)} total cost of attendance). On an apples-to-apples basis excluding loans and work-study, ${targetOffer.shortName} currently costs ${fmtUsd(annualGap)} more per year (${fmtUsd(totalGap)} more across ${targetOffer.programYears} years). I have attached a copy of that award letter for reference.`,
    );
  }

  if (benchmarkShortfall > 0) {
    lines.push(
      '',
      `In addition, GradBuddy's institutional net-price model estimates roughly ${fmtUsd(benchmark.estimatedAnnualGrants)} in annual grants/scholarships for a student at ${targetOffer.shortName} with a ${fmtUsd(benchmark.familyIncome)} household income, leaving a gap of ${fmtUsd(benchmarkShortfall)} compared to my current ${fmtUsd(targetOffer.freeGrants)} in gift aid.`,
    );
  }

  if (specialCircumstance.trim()) {
    lines.push('', `Additional family context: ${specialCircumstance.trim()}`);
  }

  if (suggestedAsk > 0) {
    lines.push(
      '',
      `If ${targetOffer.shortName} could consider an additional ${fmtUsd(suggestedAsk)} per year in renewable institutional grant or merit aid, it would reduce my reliance on high-fee ${targetOffer.degreeType === 'masters' ? 'Grad PLUS' : 'Parent PLUS'} or private loans and allow me to commit with confidence. I am also happy to provide any tax transcripts, updated FAFSA documents, or competing award PDFs needed for your committee review.`,
    );
  }

  lines.push(
    '',
    'Thank you for your time and consideration. I look forward to hearing about any options available.',
    '',
    'Sincerely,',
    studentName,
    `${targetOffer.degreeType === 'masters' ? 'M.S.' : 'B.S.'} ${targetOffer.major} Applicant`,
  );

  return lines.join('\n');
}

export function buildExportBundle({ offers, projections, assumptions, gradBuddyResults, benchmark, appealText }) {
  return {
    generatedAt: new Date().toISOString(),
    generator: 'AidLens (Cosmo Hacks 2026 College+ / GradBuddy Track)',
    assumptions,
    offers: offers.map((o) => {
      const p = projections[o.id];
      return {
        id: o.id,
        school: o.shortName,
        ipedsId: o.ipedsId,
        degreeType: o.degreeType,
        major: o.major,
        programYears: o.programYears,
        annualCOA: o.totalCOA,
        freeGrants: o.freeGrants,
        disguisedAid: o.disguisedAid,
        trueNetPrice: o.trueNetPrice,
        transparencyGrade: o.transparencyGrade,
        transparencyScore: o.transparencyScore,
        traps: o.traps.map((t) => t.title),
        totalBalanceAtGrad: p?.totalBalanceAtGrad ?? null,
        weightedApr: p ? Number((p.weightedApr * 100).toFixed(2)) : null,
        debtToSalary: p?.debtToSalary ?? null,
        breakEvenYear: p?.breakEvenYear ?? null,
        npv10Yr: p?.npv10Yr ?? null,
      };
    }),
    gradBuddyPlans: gradBuddyResults,
    benchmark,
    appealLetter: appealText,
  };
}
