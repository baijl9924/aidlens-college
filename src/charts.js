/**
 * Zero-dependency accessible inline SVG chart builders.
 * Built strictly with document.createElementNS (zero innerHTML sinks).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

const fmtShort = (n) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1000000) return `${sign}$${(abs / 1000000).toFixed(1)}M`;
  if (abs >= 1000) return `${sign}$${Math.round(abs / 1000)}k`;
  return `${sign}$${Math.round(abs)}`;
};

const fmtUsd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

function niceMax(val) {
  if (val <= 0) return 10000;
  const pow = Math.pow(10, Math.floor(Math.log10(val)));
  const scaled = val / pow;
  const mult = scaled <= 1.2 ? 1.2 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return mult * pow;
}

/**
 * Stacked bar chart comparing each offer's true annual Cost of Attendance breakdown:
 * Free Gift Aid (green) + Work-Study (blue) + Family Cash (slate) + Disguised Loans (red/amber)
 * vs. total COA marker line.
 */
export function renderCostBreakdownChart(offers) {
  const width = 760;
  const rowHeight = 68;
  const topPad = 36;
  const bottomPad = 40;
  const leftPad = 152;
  const rightPad = 92;
  const height = Math.max(220, topPad + offers.length * rowHeight + bottomPad);
  const plotW = width - leftPad - rightPad;

  const maxCOA = niceMax(Math.max(...offers.map((o) => Math.max(o.totalCOA, o.freeGrants + o.totalLoans + o.workStudy)), 20000));
  const x = (v) => leftPad + (Math.max(0, v) / maxCOA) * plotW;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    class: 'chart-svg',
    'aria-label': 'Stacked annual cost breakdown comparing free grants, loans, work-study, and out-of-pocket net price across offers',
  });
  svg.append(
    svgEl('title', {}, 'Annual Cost of Attendance vs. Aid Reality'),
    svgEl('desc', {}, 'Horizontal stacked bars separating free gift aid from repayable loans, work-study, and remaining net gap.'),
  );

  // Vertical grid ticks
  const ticks = 4;
  for (let i = 0; i <= ticks; i += 1) {
    const val = (maxCOA / ticks) * i;
    const gx = x(val);
    svg.append(
      svgEl('line', {
        x1: gx,
        y1: topPad - 8,
        x2: gx,
        y2: height - bottomPad + 4,
        class: 'chart-grid',
      }),
      svgEl('text', {
        x: gx,
        y: height - bottomPad + 22,
        'text-anchor': 'middle',
        class: 'chart-tick',
      }, fmtShort(val)),
    );
  }

  offers.forEach((o, i) => {
    const yCenter = topPad + i * rowHeight + rowHeight / 2;
    const barH = 28;
    const barY = yCenter - barH / 2;

    // School label
    svg.append(
      svgEl('text', {
        x: leftPad - 12,
        y: yCenter - 3,
        'text-anchor': 'end',
        class: 'chart-label-main',
      }, o.shortName.slice(0, 20)),
      svgEl('text', {
        x: leftPad - 12,
        y: yCenter + 13,
        'text-anchor': 'end',
        class: 'chart-label-sub',
      }, `Grade ${o.transparencyGrade} · ${o.programYears} yr`),
    );

    const free = Math.min(o.totalCOA, o.freeGrants);
    const work = Math.min(Math.max(0, o.totalCOA - free), o.workStudy);
    const loans = Math.min(Math.max(0, o.totalCOA - free - work), o.totalLoans);
    const gap = Math.max(0, o.totalCOA - free - work - loans);

    const segments = [
      { key: 'grant', val: free, cls: 'seg-grant', label: `Free gift aid: ${fmtUsd(o.freeGrants)}` },
      { key: 'work', val: work, cls: 'seg-work', label: `Work-study (earned): ${fmtUsd(o.workStudy)}` },
      { key: 'loan', val: loans, cls: 'seg-loan', label: `Loans (must repay): ${fmtUsd(o.totalLoans)}` },
      { key: 'gap', val: gap, cls: 'seg-gap', label: `Remaining cash gap: ${fmtUsd(gap)}` },
    ];

    let cursor = leftPad;
    for (const seg of segments) {
      if (seg.val <= 0) continue;
      const w = (seg.val / maxCOA) * plotW;
      const rect = svgEl('rect', {
        x: cursor,
        y: barY,
        width: Math.max(1.5, w),
        height: barH,
        rx: 2,
        class: seg.cls,
      });
      rect.append(svgEl('title', {}, `${o.shortName} - ${seg.label}`));
      svg.append(rect);
      cursor += w;
    }

    // COA right-side total label
    svg.append(
      svgEl('text', {
        x: Math.min(width - 6, x(o.totalCOA) + 8),
        y: yCenter - 2,
        class: 'chart-value',
      }, `${fmtShort(o.trueNetPrice)} net`),
      svgEl('text', {
        x: Math.min(width - 6, x(o.totalCOA) + 8),
        y: yCenter + 13,
        class: 'chart-label-sub',
      }, `of ${fmtShort(o.totalCOA)}`),
    );
  });

  // Top compact legend
  const legendItems = [
    { cls: 'seg-grant', label: 'Free grants' },
    { cls: 'seg-work', label: 'Work-study' },
    { cls: 'seg-loan', label: 'Loans (repayable)' },
    { cls: 'seg-gap', label: 'Unfunded gap' },
  ];
  let lx = leftPad;
  for (const item of legendItems) {
    svg.append(
      svgEl('rect', { x: lx, y: 10, width: 10, height: 10, rx: 2, class: item.cls }),
      svgEl('text', { x: lx + 14, y: 19, class: 'chart-legend-text' }, item.label),
    );
    lx += item.label.length * 6.5 + 34;
  }

  return svg;
}

const SERIES_COLORS = ['series-0', 'series-1', 'series-2', 'series-3'];

/**
 * Multi-offer 10-year line chart supporting two modes:
 * - 'balance': Remaining student-loan balance (Years 0 to 10 post-graduation)
 * - 'roi': Cumulative net earnings advantage over non-degree baseline
 */
export function renderTrajectoryChart(offers, projections, mode = 'roi') {
  const width = 760;
  const height = 290;
  const leftPad = 66;
  const rightPad = 26;
  const topPad = 42;
  const bottomPad = 42;
  const plotW = width - leftPad - rightPad;
  const plotH = height - topPad - bottomPad;

  const series = offers.map((o, idx) => {
    const p = projections[o.id];
    const pts =
      mode === 'balance'
        ? p.repayment[p.repayment.selectedPlan === 'extended20' ? 'extended20' : p.repayment.selectedPlan === 'idr' ? 'idr' : 'standard10'].annualBalances
        : [
            -(p.initialInvestment ?? p.totalFamilyOutOfPocket),
            ...p.yearlyROI.map((r) => r.cumulativeNetGain),
          ];
    return { offer: o, pts, cls: SERIES_COLORS[idx % SERIES_COLORS.length] };
  });

  const allVals = series.flatMap((s) => s.pts).concat([0]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals, 10000);
  const yTicks = 4;
  const roughStep = (rawMax - Math.min(0, rawMin)) / yTicks;
  const stepPow = Math.pow(10, Math.floor(Math.log10(Math.max(1, roughStep))));
  const stepScaled = roughStep / stepPow;
  const niceStep = (stepScaled <= 1 ? 1 : stepScaled <= 2 ? 2 : stepScaled <= 2.5 ? 2.5 : stepScaled <= 5 ? 5 : 10) * stepPow;
  const yMin = rawMin < 0 ? Math.floor(rawMin / niceStep) * niceStep : 0;
  const yMax = Math.max(yMin + niceStep, Math.ceil(rawMax / niceStep) * niceStep);
  const totalTicks = Math.max(1, Math.round((yMax - yMin) / niceStep));
  const span = Math.max(1, yMax - yMin);

  const x = (yr) => leftPad + (yr / 10) * plotW;
  const y = (val) => topPad + ((yMax - val) / span) * plotH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    class: 'chart-svg',
    'aria-label':
      mode === 'balance'
        ? '10-year remaining loan balance curves across offers'
        : '10-year cumulative net earnings advantage compared to baseline without degree',
  });
  svg.append(
    svgEl(
      'title',
      {},
      mode === 'balance' ? '10-Year Loan Balance Paydown' : '10-Year Cumulative Net ROI',
    ),
  );

  // Horizontal grid lines
  for (let i = 0; i <= totalTicks; i += 1) {
    const val = yMin + niceStep * i;
    const gy = y(val);
    svg.append(
      svgEl('line', {
        x1: leftPad,
        y1: gy,
        x2: width - rightPad,
        y2: gy,
        class: Math.abs(val) < 1 ? 'chart-zero-line' : 'chart-grid',
      }),
      svgEl('text', {
        x: leftPad - 8,
        y: gy + 4,
        'text-anchor': 'end',
        class: 'chart-tick',
      }, fmtShort(val)),
    );
  }

  // Highlight explicit zero line when spanning negative & positive
  if (yMin < 0 && yMax > 0) {
    svg.append(
      svgEl('line', {
        x1: leftPad,
        y1: y(0),
        x2: width - rightPad,
        y2: y(0),
        class: 'chart-zero-line',
      }),
    );
  }

  // X-axis year ticks
  for (let yr = 0; yr <= 10; yr += 2) {
    svg.append(
      svgEl('text', {
        x: x(yr),
        y: height - 14,
        'text-anchor': 'middle',
        class: 'chart-tick',
      }, `Yr ${yr}`),
    );
  }

  // Draw curves
  for (const s of series) {
    const d = s.pts
      .map((val, yr) => `${yr === 0 ? 'M' : 'L'} ${x(yr).toFixed(1)} ${y(val).toFixed(1)}`)
      .join(' ');
    svg.append(
      svgEl('path', {
        d,
        fill: 'none',
        class: `chart-line ${s.cls}`,
      }),
    );
    // End dot + label
    const lastVal = s.pts[s.pts.length - 1];
    const dot = svgEl('circle', {
      cx: x(10),
      cy: y(lastVal),
      r: 4,
      class: `chart-dot ${s.cls}`,
    });
    dot.append(svgEl('title', {}, `${s.offer.shortName} Yr 10: ${fmtUsd(lastVal)}`));
    svg.append(dot);

    // Start dot
    const startDot = svgEl('circle', {
      cx: x(0),
      cy: y(s.pts[0]),
      r: 3,
      class: `chart-dot ${s.cls}`,
    });
    startDot.append(svgEl('title', {}, `${s.offer.shortName} Grad (Yr 0): ${fmtUsd(s.pts[0])}`));
    svg.append(startDot);
  }

  // Compact top legend
  let lx = leftPad;
  series.forEach((s) => {
    const name = s.offer.shortName.slice(0, 22);
    svg.append(
      svgEl('rect', { x: lx, y: 12, width: 12, height: 4, rx: 2, class: `chart-swatch ${s.cls}` }),
      svgEl('text', { x: lx + 17, y: 18, class: 'chart-legend-text' }, name),
    );
    lx += name.length * 6.5 + 38;
  });

  return svg;
}

/**
 * Horizontal stacked allocation bar for GradBuddy borrowing mix.
 */
export function renderBorrowingMixChart(loans) {
  const width = 640;
  const height = 74;
  const total = loans.reduce((s, l) => s + (Number(l.borrowed) || 0), 0);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    class: 'chart-svg',
    'aria-label': 'GradBuddy optimized loan allocation by type',
  });

  if (total <= 0) {
    svg.append(
      svgEl('rect', { x: 0, y: 16, width, height: 24, rx: 6, class: 'seg-grant' }),
      svgEl('text', { x: width / 2, y: 32, 'text-anchor': 'middle', class: 'chart-empty-on-bar' }, 'Zero Borrowing Required'),
    );
    return svg;
  }

  const classes = ['seg-grant', 'seg-work', 'seg-loan', 'seg-gap'];
  let cx = 0;
  let lx = 0;
  loans.forEach((l, i) => {
    const amt = Number(l.borrowed) || 0;
    const w = (amt / total) * width;
    const cls = classes[i % classes.length];
    const r = svgEl('rect', {
      x: cx,
      y: 8,
      width: Math.max(2, w),
      height: 26,
      rx: 2,
      class: cls,
    });
    r.append(svgEl('title', {}, `${l.name}: ${fmtUsd(amt)} (${Math.round((amt / total) * 100)}%)`));
    svg.append(r);
    cx += w;

    const label = `${l.name}: ${fmtShort(amt)}`;
    svg.append(
      svgEl('rect', { x: lx, y: 48, width: 10, height: 10, rx: 2, class: cls }),
      svgEl('text', { x: lx + 14, y: 57, class: 'chart-legend-text' }, label),
    );
    lx += Math.min(200, label.length * 6.5 + 32);
  });

  return svg;
}
