/**
 * Realistic sample financial aid offer letters paired with verified
 * GradBuddy Plan API IPEDS unit IDs and projected 2031 Computer Science pay.
 *
 * All four presets intentionally flow through the exact same deterministic
 * letter parser used for arbitrary user-pasted offer letters.
 */

export const PRESET_OFFERS = [
  {
    id: 'umn',
    shortName: 'UMN Twin Cities',
    ipedsId: 174066,
    homeState: 'MN',
    degreeType: 'bachelors',
    major: 'Computer Science',
    programYears: 4,
    familyIncomeDefault: 68000,
    familyContribution: 2500,
    startingSalary: 108115,
    salarySource: 'GradBuddy IPEDS/projected 2031 (school_major)',
    tag: 'Public In-State',
    rawText: `University of Minnesota-Twin Cities
Office of Student Finance - Undergraduate Award Notice (2026-2027)
Student: Alex Rivera | Program: B.S. Computer Science (In-State)

Estimated Cost of Attendance (Annual)
Tuition and Mandatory Fees: $17,464
Housing and Food (On-Campus): $13,500
Books, Supplies, and Transportation: $3,200

Grants and Scholarships (Gift Aid - Does Not Need Repayment)
Federal Pell Grant: $4,200
Minnesota State Grant: $3,800
Maroon & Gold Merit Scholarship (Renewable 4 Years): $4,000
CS Department First-Year Welcome Award (One-Time): $1,500

Work-Study & Student Loan Options (Optional)
Federal Work-Study Eligibility: $2,500
Federal Direct Subsidized Loan: $3,500
Federal Direct Unsubsidized Loan: $2,000

Estimated Net Price After Gift Aid: $20,664`,
  },
  {
    id: 'bu',
    shortName: 'Boston University',
    ipedsId: 164988,
    homeState: 'CA',
    degreeType: 'bachelors',
    major: 'Computer Science',
    programYears: 4,
    familyIncomeDefault: 75000,
    familyContribution: 4000,
    startingSalary: 117495,
    salarySource: 'GradBuddy IPEDS/projected 2031 (school_major)',
    tag: 'Disguised-Loan Trap',
    rawText: `Boston University
Financial Assistance Award Summary (Annual Academic Year)
Program: B.S. Computer Science (Private)

Direct Billed Charges
Tuition: $75,944
Required Student Fees: $1,250
On-Campus Room and Board: $21,211

Your Total Financial Aid Package: $78,905
Presidential Merit Scholarship (Renewable): $18,000
BU Need-Based Grant (Annual): $12,000
Federal Work-Study Award: $3,000
Federal Direct Subsidized Loan: $3,500
Federal Direct Unsubsidized Loan: $2,000
Federal Direct Parent PLUS Loan Eligibility: $40,405

Estimated Remaining Balance Due: $19,500`,
  },
  {
    id: 'umich',
    shortName: 'UMich Ann Arbor',
    ipedsId: 170976,
    homeState: 'TX',
    degreeType: 'bachelors',
    major: 'Computer and Information Sciences, General',
    programYears: 4,
    familyIncomeDefault: 85000,
    familyContribution: 5000,
    startingSalary: 148267,
    salarySource: 'GradBuddy IPEDS/projected 2031 (school_major)',
    tag: 'Out-of-State Flagship',
    rawText: `University of Michigan-Ann Arbor
Office of Financial Aid - Award Offer (Fall/Winter Per-Semester Breakdown)
Program: B.S. Computer and Information Sciences (Non-Resident)

Direct Costs (Per Semester)
Non-Resident Tuition & Fees: $30,900 / semester
Housing and Meal Plan: $7,600 / semester
Books & Personal Expenses: $1,450 / semester

Total Aid Offered (Annual): $31,900
Victors Award Grant (One-Time Freshman): $4,500
Engineering Out-of-State Merit Grant: $12,000
Federal Work-Study: $2,400
Federal Direct Subsidized Loan: $3,500
Federal Direct Unsubsidized Loan: $2,000
Private Alternative Loan Option: $7,500`,
  },
  {
    id: 'cmu_ms',
    shortName: 'Carnegie Mellon MS',
    ipedsId: 211440,
    homeState: 'PA',
    degreeType: 'masters',
    major: 'Computer Science',
    programYears: 2,
    familyIncomeDefault: 65000,
    familyContribution: 6000,
    startingSalary: 171724,
    salarySource: 'GradBuddy IPEDS/projected 2031 (school_major)',
    tag: 'Graduate MS (2-Yr)',
    rawText: `Carnegie Mellon University
School of Computer Science - Graduate Financial Aid Notice
Program: M.S. Computer Science (2-Year Graduate Degree)

Estimated Annual Cost of Attendance
Graduate Tuition: $56,845
Mandatory Graduate Fees: $1,150
Living Expenses (Room & Board): $20,258
Books, Health Insurance, and Travel: $4,200

Total Graduate Fellowship & Aid Package: $66,453
SCS Dean's Tuition Fellowship (Renewable): $12,000
Graduate Research Assistantship Stipend: $6,000
Federal Direct Unsubsidized Loan (Grad): $20,500
Federal Direct Grad PLUS Loan: $27,953`,
  },
];

export const KNOWN_SCHOOLS = [
  { match: /minnesota/i, ipedsId: 174066, shortName: 'UMN Twin Cities', homeState: 'MN', major: 'Computer Science' },
  { match: /boston university|\bbu\b/i, ipedsId: 164988, shortName: 'Boston University', homeState: 'MA', major: 'Computer Science' },
  { match: /michigan/i, ipedsId: 170976, shortName: 'UMich Ann Arbor', homeState: 'MI', major: 'Computer and Information Sciences, General' },
  { match: /carnegie mellon|\bcmu\b/i, ipedsId: 211440, shortName: 'Carnegie Mellon MS', homeState: 'PA', major: 'Computer Science' },
  { match: /new york university|\bnyu\b/i, ipedsId: 193900, shortName: 'NYU', homeState: 'NY', major: 'Computer Science' },
  { match: /georgia institute|\bgeorgia tech\b/i, ipedsId: 139755, shortName: 'Georgia Tech', homeState: 'GA', major: 'Computer Science' },
  { match: /purdue/i, ipedsId: 243780, shortName: 'Purdue University', homeState: 'IN', major: 'Computer Science' },
  { match: /berkeley|\bucb\b/i, ipedsId: 110635, shortName: 'UC Berkeley', homeState: 'CA', major: 'Computer Science' },
];

export const DEFAULT_ASSUMPTIONS = {
  tuitionInflationRate: 0.03,
  salaryGrowthRate: 0.03,
  discountRate: 0.05,
  baselineNoDegreeSalary: 42000,
  subApr: 0.0652,
  unsubApr: 0.0652,
  gradUnsubApr: 0.0808,
  plusApr: 0.0907,
  privateApr: 0.079,
  federalSubUnsubOriginationFee: 0.01057,
  plusOriginationFee: 0.04228,
  repaymentPlan: 'standard', // 'standard' | 'extended20' | 'idr'
  extraMonthlyPayment: 0,
  salaryMultiplier: 1.0,
};
