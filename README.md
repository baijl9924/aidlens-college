# AidLens

AidLens is an open-source, zero-dependency financial aid award letter decoder, true-net-cost comparator, 10-year ROI simulator, and appeal letter generator built for **Cosmo Hacks 2026** (College+ Division and GradBuddy Track).

Live demo: https://baijl9924.github.io/aidlens-college/

## What it does

1. Decodes raw financial aid award letter text (`src/parser.js`) and exposes common traps:
   - Loans and work-study bundled inside a school's "Total Financial Aid Package" headline
   - High-fee Parent PLUS and Grad PLUS loans (4.228% upfront origination fee, ~9.07% APR)
   - Private alternative loans lacking federal repayment protections
   - Non-renewable first-year-only scholarships that spike net cost in Years 2 to 4
   - Per-semester cost tables silently compared against annual totals (auto-converted x2)
   - Missing indirect costs (books, supplies, transportation) and overstated net-price discounts
2. Models exact multi-year cost and 10-year post-graduation ROI (`src/finance.js`):
   - Monthly compounding in-school interest accrual on unsubsidized, PLUS, and private tranches (subsidized loans accrue $0 while enrolled)
   - Federal loan origination fee gross-up (FY25-26 statutory rates)
   - Standard 10-year fixed, Extended 20-year fixed, and Income-Driven Repayment (10% discretionary above 150% FPL) curves
   - Debt-to-first-year-salary stress indicator, break-even year interpolation, and 10-year Net Present Value
3. Connects live to the **GradBuddy Plan API** (`src/gradbuddy.js`):
   - Base endpoint: `https://plan.gradbuddy.io` (OpenAPI 3.1, CORS `*`, no API key required)
   - `GET /health` probes solver readiness and engine version (`highs-wasm`)
   - `GET /v1/colleges/{unit_id}/majors?degree_type=...` pulls projected 2031 first-year salaries
   - `POST /v1/plan` with `fill_defaults: false` runs GradBuddy's `highs-wasm` MILP optimizer on the exact decoded offer and returns a cryptographically signed share link
   - `POST /v1/plan` with `fill_defaults: true` estimates Pell, state, and institutional grants for a student's household income so students can spot underpaying aid packages
   - Includes a transparent HTTP wire log modal and instant local deterministic fallback when offline
4. Drafts concrete, numbers-backed financial aid appeal letters (`src/appeal.js`) exportable as `.txt`, `.md`, and `.json`.

## Architecture & privacy

- Zero build step, zero runtime npm dependencies, zero external font/JS/CSS CDNs
- Strictly uses `document.createElement` / `createElementNS` (zero `innerHTML` sinks)
- Light and dark mode with `color-scheme: light dark`, `light-dark()`, and persistent override toggle
- Native `<dialog closedby="any">` modals with light-dismiss fallback and `@container` responsive stacked tables
- State persists locally in `localStorage`; pasted offer letters never leave the browser unless the user clicks a GradBuddy action

## Local verification

```sh
npm run check
npm test
```

## AI tool disclosure

Built with Google Antigravity coding assistance during Cosmo Hacks 2026. All financial formulas, parser rules, GradBuddy API payloads, SVG charts, and UI interactions are verified by automated unit tests (`node --test`) and headless Chromium visual checks.

## License

MIT
