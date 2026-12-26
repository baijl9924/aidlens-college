/**
 * Deterministic financial aid offer letter parser and trap detector.
 * Zero external dependencies; safe for both browser ES modules and Node tests.
 */

import { KNOWN_SCHOOLS } from './presets.js';

const MONEY_RE = /(?:\$\s*)?(\d{1,3}(?:,\d{3})+|\d{3,6})(?:\.(\d{1,2}))?/g;

const SUMMARY_TOTAL_RE =
  /\b(total\s+(?:financial\s+|graduate\s+)?(?:aid|fellowship|package|cost|charges|coa|award)|estimated\s+(?:net\s+price|remaining\s+balance|cost\s+of\s+attendance|annual\s+cost)|cost\s+of\s+attendance\s*\(|net\s+price\s+after|remaining\s+balance|balance\s+due|your\s+net\s+cost|out[- ]of[- ]pocket)/i;

const CLAIMED_AID_RE =
  /\b(?:your\s+)?total\s+(?:financial\s+|graduate\s+)?(?:aid|fellowship(?:\s*&\s*aid)?|award(?:\s+package)?|assistance)(?:\s+package|\s+offered)?\b/i;

const CLAIMED_NET_RE =
  /\b(?:estimated\s+)?(?:net\s+price|remaining\s+balance(?:\s+due)?|balance\s+due|out[- ]of[- ]pocket(?:\s+cost)?)\b/i;

const ONE_TIME_RE =
  /\b(one[- ]?time|first[- ]?year\s+only|freshman\s+only|non[- ]?renewable|1[- ]?year\s+only|welcome\s+award|single[- ]?year)\b/i;

const PER_SEMESTER_RE =
  /(?:\/\s*sem(?:ester)?\b|\bper\s+semester\b|\bper\s+term\b|\bfall\s+only\b|\bspring\s+only\b)/i;

const SECTION_SEMESTER_RE = /\bper[- ]semester\b/i;
const SECTION_ANNUAL_RE = /\b(annual|yearly|per\s+year|202\d[-–]202\d)\b/i;

const CATEGORY_RULES = [
  {
    category: 'parent_plus_loan',
    re: /\b(parent\s+plus|grad(?:uate)?\s+plus|direct\s+plus|federal\s+plus|plus\s+loan)\b/i,
  },
  {
    category: 'private_loan',
    re: /\b(private\s+(?:alternative\s+|student\s+|education\s+)?loan|alternative\s+loan|sallie\s+mae|sofi\s+loan|discover\s+loan|college\s+ave|institutional\s+loan)\b/i,
  },
  {
    category: 'unsubsidized_loan',
    re: /\b(unsubsidized|unsub\b|direct\s+unsub)/i,
  },
  {
    category: 'subsidized_loan',
    re: /\b(subsidized|sub\b(?!ject|sid)|direct\s+sub)/i,
  },
  {
    category: 'work_study',
    re: /\b(work[- ]?study|fws\b|student\s+employment|campus\s+job|self[- ]?help)\b/i,
  },
  {
    category: 'grant',
    re: /\b(pell|seog|grant|scholarship|fellowship|stipend|assistantship|tuition\s+waiver|remission|merit\s+award|need[- ]based\s+aid|welcome\s+award|gift\s+aid|victors\s+award|presidential\s+award)\b/i,
  },
  {
    category: 'fees',
    re: /\b(mandatory\s+(?:graduate\s+|student\s+)?fees?|required\s+(?:student\s+)?fees?|student\s+fees?|tech(?:nology)?\s+fee|activity\s+fee|university\s+fee|course\s+fees?)\b/i,
  },
  {
    category: 'tuition',
    re: /\b(tuition|instructional\s+fee)\b/i,
  },
  {
    category: 'housing',
    re: /\b(room\s*(?:&|and)\s*board|housing\s*(?:&|and)\s*(?:food|meal)|meal\s+plan|on[- ]campus\s+housing|off[- ]campus\s+housing|dorm|living\s+expenses)\b/i,
  },
  {
    category: 'indirect',
    re: /\b(books?|supplies|transport(?:ation)?|travel|personal\s+expenses?|health\s+insurance|miscellaneous|misc\.?)\b/i,
  },
];

function extractLastMoney(line) {
  let match;
  let last = null;
  MONEY_RE.lastIndex = 0;
  while ((match = MONEY_RE.exec(line)) !== null) {
    const raw = match[1].replace(/,/g, '') + (match[2] ? '.' + match[2] : '');
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value)) continue;
    // Ignore bare years like "2026" or "2027" unless preceded by "$"
    const startIdx = match.index;
    const prefix = line.slice(Math.max(0, startIdx - 2), startIdx);
    const hasDollar = prefix.includes('$') || match[0].startsWith('$');
    if (!hasDollar && value >= 1990 && value <= 2035 && !match[2]) continue;
    last = { value, hasDollar };
  }
  return last;
}

function classifyLine(line) {
  // Handle "Tuition & Fees" -> tuition (avoid double-counting into fees)
  if (/\btuition\s*(?:&|and)\s*(?:mandatory\s+)?fees?\b/i.test(line)) {
    return 'tuition';
  }
  // Handle "Grant / Loan" ambiguity: loans win over generic "award" or "aid"
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(line)) {
      return rule.category;
    }
  }
  // Fallback: bare "loan" word
  if (/\bloan\b/i.test(line)) return 'private_loan';
  return null;
}

function cleanLabel(line) {
  return line
    .replace(/\$\s*[\d,]+(?:\.\d{1,2})?/g, '')
    .replace(/\s*\/\s*(?:sem(?:ester)?|yr|year)\b/gi, '')
    .replace(/[:|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
}

function detectSchoolName(lines, fallback) {
  if (fallback) return fallback;
  for (const line of lines.slice(0, 4)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length < 3 || trimmed.length > 80) continue;
    if (/^(office|student|program|estimated|direct|grants|work-study|total|financial aid notice)/i.test(trimmed)) {
      continue;
    }
    return trimmed;
  }
  return 'Custom College Offer';
}

function detectDegree(text, hint) {
  if (hint) return hint;
  if (/\b(m\.?s\.?|m\.?a\.?|m\.?eng|m\.?b\.?a|graduate\s+(?:degree|financial|tuition)|master['’]?s|grad\s+plus|ph\.?d)\b/i.test(text)) {
    return 'masters';
  }
  return 'bachelors';
}

function detectYears(text, degreeType, hint) {
  if (Number.isFinite(hint) && hint >= 1 && hint <= 8) return Math.round(hint);
  const m = text.match(/\b([1-6])[- ]?year\b/i);
  if (m) return Number.parseInt(m[1], 10);
  return degreeType === 'masters' ? 2 : 4;
}

/**
 * Computes transparency traps & letter grade from structured financial totals.
 */
export function evaluateTraps(offer) {
  const traps = [];
  let penalty = 0;

  const freeGrants = offer.recurringGrants + offer.oneTimeGrants;
  const totalLoans = offer.subsidizedLoans + offer.unsubsidizedLoans + offer.parentPlusLoans + offer.privateLoans;
  const totalCOA = offer.tuition + offer.fees + offer.housing + offer.indirect;
  const trueNetPrice = Math.max(0, totalCOA - freeGrants);
  const nonGrantBundled = offer.workStudy + totalLoans;

  // Trap 1: Claimed "Total Aid" includes loans or work-study
  let disguisedAid = 0;
  if (offer.claimedAidTotal > freeGrants + 250) {
    disguisedAid = Math.min(nonGrantBundled, offer.claimedAidTotal - freeGrants);
    if (disguisedAid < offer.claimedAidTotal - freeGrants - 100) {
      disguisedAid = offer.claimedAidTotal - freeGrants;
    }
  } else if (totalLoans > 0 && offer.claimedAidTotal === 0 && offer.parentPlusLoans > 0) {
    // Letter bundles PLUS right under awards without calling it separate debt
    disguisedAid = offer.parentPlusLoans;
  }

  const trapPercent =
    offer.claimedAidTotal > 0
      ? Math.round((disguisedAid / offer.claimedAidTotal) * 100)
      : totalLoans > 0 && freeGrants + totalLoans > 0
        ? Math.round((totalLoans / (freeGrants + totalLoans)) * 100)
        : 0;

  if (disguisedAid > 500) {
    const sev = disguisedAid >= 15000 ? 'high' : disguisedAid >= 5000 ? 'medium' : 'low';
    penalty += sev === 'high' ? 36 : sev === 'medium' ? 22 : 10;
    traps.push({
      id: 'disguised_loans',
      severity: sev,
      amount: Math.round(disguisedAid),
      title: `Disguised loans & work-study bundled as "aid"`,
      detail: `The letter counts $${Math.round(disguisedAid).toLocaleString('en-US')} of repayable loans or earned work-study as aid${offer.claimedAidTotal > 0 ? ` (${trapPercent}% of the claimed $${Math.round(offer.claimedAidTotal).toLocaleString('en-US')} package)` : ''}. That does not lower your true net price.`,
    });
  }

  // Trap 2: Heavy Parent PLUS / Grad PLUS reliance
  if (offer.parentPlusLoans >= 2000) {
    const sev = offer.parentPlusLoans >= 15000 ? 'high' : 'medium';
    penalty += sev === 'high' ? 24 : 12;
    traps.push({
      id: 'plus_loan',
      severity: sev,
      amount: Math.round(offer.parentPlusLoans),
      title: `High-fee PLUS loan included (${offer.degreeType === 'masters' ? 'Grad PLUS' : 'Parent PLUS'})`,
      detail: `$${Math.round(offer.parentPlusLoans).toLocaleString('en-US')}/yr carries a 4.228% federal origination fee upfront plus ~9.07% interest accruing immediately while in school.`,
    });
  }

  // Trap 3: Private loan gap filler
  if (offer.privateLoans >= 2000) {
    penalty += 18;
    traps.push({
      id: 'private_loan',
      severity: offer.privateLoans >= 10000 ? 'high' : 'medium',
      amount: Math.round(offer.privateLoans),
      title: `Private loan gap filler without federal protections`,
      detail: `$${Math.round(offer.privateLoans).toLocaleString('en-US')}/yr in private loans lacks income-driven repayment and federal forgiveness options.`,
    });
  }

  // Trap 4: One-time / non-renewable first-year grants
  if (offer.oneTimeGrants > 0) {
    penalty += offer.oneTimeGrants >= 4000 ? 14 : 7;
    traps.push({
      id: 'one_time_grant',
      severity: offer.oneTimeGrants >= 4000 ? 'medium' : 'low',
      amount: Math.round(offer.oneTimeGrants),
      title: `First-year-only scholarship jumps cost in Year 2`,
      detail: `$${Math.round(offer.oneTimeGrants).toLocaleString('en-US')} is non-renewable, raising your annual net price in years 2-${offer.programYears} unless replaced.`,
    });
  }

  // Trap 5: Missing indirect costs (books, travel, personal)
  if (offer.indirect === 0 && totalCOA > 0) {
    penalty += 12;
    traps.push({
      id: 'missing_indirect',
      severity: 'medium',
      amount: 3200,
      title: `Books, transport & personal costs omitted`,
      detail: `Schools typically add $2,800-$4,200/yr in indirect costs. Leaving them out understates real out-of-pocket cash needed.`,
    });
  }

  // Trap 6: Claimed net price understates true net price
  if (offer.claimedNetPrice > 0 && trueNetPrice - offer.claimedNetPrice > 1000) {
    const gap = Math.round(trueNetPrice - offer.claimedNetPrice);
    penalty += gap >= 10000 ? 16 : 8;
    traps.push({
      id: 'net_price_gap',
      severity: gap >= 10000 ? 'high' : 'medium',
      amount: gap,
      title: `True net price is $${gap.toLocaleString('en-US')}/yr higher than stated`,
      detail: `Letter shows $${Math.round(offer.claimedNetPrice).toLocaleString('en-US')}, vs $${Math.round(trueNetPrice).toLocaleString('en-US')} true annual net price (COA minus gift aid).`,
    });
  }

  // Trap 7: Per-semester doubling applied
  if (offer.semesterLinesConverted > 0) {
    traps.push({
      id: 'semester_converted',
      severity: 'info',
      amount: 0,
      title: `Converted ${offer.semesterLinesConverted} per-semester line item(s) to annual`,
      detail: `Detected term/semester labels and multiplied by 2 so all schools compare apples-to-apples on a full academic year.`,
    });
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const grade = score >= 88 ? 'A' : score >= 74 ? 'B' : score >= 58 ? 'C' : score >= 40 ? 'D' : 'F';

  return {
    traps,
    disguisedAid: Math.round(disguisedAid),
    trapPercent,
    transparencyScore: score,
    transparencyGrade: grade,
  };
}

/**
 * Parse a raw financial aid letter string into a normalized offer object.
 */
export function parseOfferLetter(rawText, overrides = {}) {
  const text = String(rawText ?? '').trim();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const buckets = {
    tuition: 0,
    fees: 0,
    housing: 0,
    indirect: 0,
    recurringGrants: 0,
    oneTimeGrants: 0,
    workStudy: 0,
    subsidizedLoans: 0,
    unsubsidizedLoans: 0,
    parentPlusLoans: 0,
    privateLoans: 0,
  };

  let claimedAidTotal = 0;
  let claimedNetPrice = 0;
  let semesterMode = false;
  let semesterLinesConverted = 0;
  const lineItems = [];

  for (const line of lines) {
    // Track section headers for per-semester vs annual mode
    if (SECTION_SEMESTER_RE.test(line) && !extractLastMoney(line)) {
      semesterMode = true;
      continue;
    }
    if (SECTION_ANNUAL_RE.test(line) && !extractLastMoney(line) && !SECTION_SEMESTER_RE.test(line)) {
      semesterMode = false;
      continue;
    }

    const money = extractLastMoney(line);
    if (!money) continue;

    let amount = money.value;

    // Check summary / claimed totals before line-item bucketing
    if (SUMMARY_TOTAL_RE.test(line)) {
      const isLineSemester = PER_SEMESTER_RE.test(line);
      const val = isLineSemester ? amount * 2 : amount;
      if (CLAIMED_AID_RE.test(line) && claimedAidTotal === 0) {
        claimedAidTotal = val;
      } else if (CLAIMED_NET_RE.test(line) && claimedNetPrice === 0) {
        claimedNetPrice = val;
      }
      continue;
    }

    const category = classifyLine(line);
    if (!category) continue;

    const isSemester = PER_SEMESTER_RE.test(line) || (semesterMode && (category === 'tuition' || category === 'fees' || category === 'housing' || category === 'indirect'));
    if (isSemester) {
      amount *= 2;
      semesterLinesConverted += 1;
    }

    const isOneTime = category === 'grant' && ONE_TIME_RE.test(line);
    const label = cleanLabel(line);

    switch (category) {
      case 'tuition':
        buckets.tuition += amount;
        break;
      case 'fees':
        buckets.fees += amount;
        break;
      case 'housing':
        buckets.housing += amount;
        break;
      case 'indirect':
        buckets.indirect += amount;
        break;
      case 'grant':
        if (isOneTime) buckets.oneTimeGrants += amount;
        else buckets.recurringGrants += amount;
        break;
      case 'work_study':
        buckets.workStudy += amount;
        break;
      case 'subsidized_loan':
        buckets.subsidizedLoans += amount;
        break;
      case 'unsubsidized_loan':
        buckets.unsubsidizedLoans += amount;
        break;
      case 'parent_plus_loan':
        buckets.parentPlusLoans += amount;
        break;
      case 'private_loan':
        buckets.privateLoans += amount;
        break;
      default:
        break;
    }

    lineItems.push({
      label,
      category,
      amount: Math.round(amount),
      isOneTime,
      convertedFromSemester: isSemester,
    });
  }

  const schoolName = detectSchoolName(lines, overrides.shortName);
  const matchedKnown = KNOWN_SCHOOLS.find((s) => s.match.test(text) || s.match.test(schoolName));
  const degreeType = detectDegree(text, overrides.degreeType);
  const programYears = detectYears(text, degreeType, overrides.programYears);

  const freeGrants = buckets.recurringGrants + buckets.oneTimeGrants;
  const totalLoans =
    buckets.subsidizedLoans + buckets.unsubsidizedLoans + buckets.parentPlusLoans + buckets.privateLoans;
  const totalCOA = buckets.tuition + buckets.fees + buckets.housing + buckets.indirect;

  // If the letter didn't declare an explicit claimed aid total, derive whether it bundled loans under total package
  const offer = {
    id: overrides.id || `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    shortName: schoolName,
    ipedsId: overrides.ipedsId ?? matchedKnown?.ipedsId ?? null,
    homeState: overrides.homeState ?? matchedKnown?.homeState ?? 'MN',
    degreeType,
    major: overrides.major ?? matchedKnown?.major ?? 'Computer Science',
    programYears,
    familyIncomeDefault: overrides.familyIncomeDefault ?? 75000,
    familyContribution: overrides.familyContribution ?? 3000,
    startingSalary: overrides.startingSalary ?? (degreeType === 'masters' ? 115000 : 78000),
    salarySource: overrides.salarySource ?? 'Editable estimate (click GradBuddy to fetch 2031 pay)',
    tag: overrides.tag ?? 'Custom Letter',
    rawText: text,
    ...Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, Math.round(v)])),
    freeGrants: Math.round(freeGrants),
    totalLoans: Math.round(totalLoans),
    totalCOA: Math.round(totalCOA),
    trueNetPrice: Math.round(Math.max(0, totalCOA - freeGrants)),
    claimedAidTotal: Math.round(claimedAidTotal),
    claimedNetPrice: Math.round(claimedNetPrice),
    semesterLinesConverted,
    lineItems,
  };

  return {
    ...offer,
    ...evaluateTraps(offer),
  };
}

/**
 * Recompute derived totals and trap diagnostics after a user edits numeric fields.
 */
export function normalizeOffer(offer) {
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : 0);
  const next = {
    ...offer,
    tuition: num(offer.tuition),
    fees: num(offer.fees),
    housing: num(offer.housing),
    indirect: num(offer.indirect),
    recurringGrants: num(offer.recurringGrants),
    oneTimeGrants: num(offer.oneTimeGrants),
    workStudy: num(offer.workStudy),
    subsidizedLoans: num(offer.subsidizedLoans),
    unsubsidizedLoans: num(offer.unsubsidizedLoans),
    parentPlusLoans: num(offer.parentPlusLoans),
    privateLoans: num(offer.privateLoans),
    claimedAidTotal: num(offer.claimedAidTotal),
    claimedNetPrice: num(offer.claimedNetPrice),
    familyContribution: num(offer.familyContribution),
    startingSalary: num(offer.startingSalary),
    programYears: Math.max(1, Math.min(8, Math.round(Number(offer.programYears) || 4))),
  };

  next.freeGrants = next.recurringGrants + next.oneTimeGrants;
  next.totalLoans =
    next.subsidizedLoans + next.unsubsidizedLoans + next.parentPlusLoans + next.privateLoans;
  next.totalCOA = next.tuition + next.fees + next.housing + next.indirect;
  next.trueNetPrice = Math.max(0, next.totalCOA - next.freeGrants);

  return {
    ...next,
    ...evaluateTraps(next),
  };
}
