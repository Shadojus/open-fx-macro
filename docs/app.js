/**
 * Open FX Macro — web terminal
 * No external dependencies. All rates are computed by the shared engine (engine.js, generated
 * from src/engine.mjs), so this page returns exactly what the Node, Python, REST and MCP
 * surfaces return:
 *   1. FX cross matrix with backward resolution over weekends and TARGET closing days
 *   2. Rate history with SVG chart and watchlist (daily ECB layer, quarterly Treasury layer)
 *   3. Converter with exact BigInt arithmetic and the derivation of every result
 *   4. Macro table and CPI purchasing power calculator (World Bank)
 */

(() => {
  'use strict';

  // --- Constants & Metadata ---
  const CURRENCY_FLAGS = {
    EUR: '🇪🇺', USD: '🇺🇸', JPY: '🇯🇵', BGN: '🇧🇬', CZK: '🇨🇿', DKK: '🇩🇰',
    GBP: '🇬🇧', HUF: '🇭🇺', PLN: '🇵🇱', RON: '🇷🇴', SEK: '🇸🇪', CHF: '🇨🇭',
    ISK: '🇮🇸', NOK: '🇳🇴', TRY: '🇹🇷', AUD: '🇦🇺', BRL: '🇧🇷', CAD: '🇨🇦',
    CNY: '🇨🇳', HKD: '🇭🇰', IDR: '🇮🇩', ILS: '🇮🇱', INR: '🇮🇳', KRW: '🇰🇷',
    MXN: '🇲🇽', MYR: '🇲🇾', NZD: '🇳🇿', PHP: '🇵🇭', SGD: '🇸🇬', THB: '🇹🇭',
    ZAR: '🇿🇦', TWD: '🇹🇼', AED: '🇦🇪', SAR: '🇸🇦'
  };

  const CURRENCY_GROUPS = {
    g10: {
      name: 'G10 Majors (10)',
      codes: ['EUR', 'USD', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD', 'SEK', 'NOK']
    },
    europe: {
      name: 'Eurozone & Nordic (12)',
      codes: ['EUR', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'ISK']
    },
    apac: {
      name: 'Asia-Pacific (13)',
      codes: ['JPY', 'AUD', 'NZD', 'CNY', 'HKD', 'SGD', 'KRW', 'INR', 'IDR', 'MYR', 'PHP', 'THB', 'TWD']
    },
    americas_mea: {
      name: 'Americas & MEA (9)',
      codes: ['USD', 'CAD', 'BRL', 'MXN', 'ZAR', 'TRY', 'ILS', 'AED', 'SAR']
    },
    all: {
      name: 'All Currencies',
      codes: [] // filled dynamically
    }
  };

  const { createFxEngine, lookupRate, roundDecimal, SOURCE_TREASURY } = globalThis.OpenFxMacroEngine;

  // Business days shown in the daily rate history
  const HISTORY_DAYS = 90;
  // Years shown in the CPI bar chart
  const CPI_CHART_YEARS = 10;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  // Convert ISO-2 country code to emoji flag
  function iso2ToFlag(iso2) {
    if (!iso2 || typeof iso2 !== 'string' || iso2.length !== 2) return '🌐';
    const upper = iso2.toUpperCase();
    return String.fromCodePoint(...[...upper].map(c => 127397 + c.charCodeAt(0)));
  }

  // --- Calendar Date Utilities ---
  function stepBackDate(isoDate, days) {
    const d = new Date(`${isoDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  }

  function getDayOfWeekName(isoDate) {
    const d = new Date(`${isoDate}T00:00:00Z`);
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
  }

  // --- Application State ---
  const state = {
    data: null,
    currencies: [],
    currencyMap: new Map(),
    sortedDates: [],
    earliestDate: '',
    latestDate: '',
    macroList: [],
    meta: null,

    // UI state
    activeTab: 'matrix',
    matrixGroup: 'g10',
    matrixDate: '',
    selectedPair: { from: 'EUR', to: 'USD' },
    
    // Sparkline state
    sparklineFrom: 'EUR',
    sparklineTo: 'USD',
    sparklineBase: 'EUR',
    watchlistSearch: '',
    watchlistSort: { col: 'changePct', asc: false },

    // Converter state
    convertAmount: 10000,
    convertFrom: 'EUR',
    convertTo: 'USD',
    convertDate: '',
    convertDecimals: 4,
    convertRounding: 'half-even',

    // Macro state
    macroSearch: '',
    macroRegion: 'countries',
    macroSort: { col: 'gdpUsd', asc: false },
    cpiAmount: 1000,
    cpiCountry: 'US',
    cpiFromYear: null,
    cpiToYear: null
  };

  // --- Engine adapter ---
  // Rates, dates and rounding come from the shared engine. The adapter only adds what the terminal
  // shows on top: the two EUR legs of a cross rate, a note on the date and the extremes of a series.
  function createTerminalEngine(dataset) {
    const core = createFxEngine(dataset);
    const meta = core.getDatasetMeta();
    const base = meta.baseCurrency;
    const dailyDates = Object.keys(dataset.rates || {}).sort();
    const quarterly = dataset.treasuryQuarterlyRates || {};

    function dateNote(res) {
      if (res.source === SOURCE_TREASURY) return 'Quarter-End Rate';
      if (res.fallbackDays === 0) return 'Business Day';
      if (res.requestedDate > meta.latestDate) return 'After Latest Dataset Day';
      const dow = getDayOfWeekName(res.requestedDate);
      if (dow === 'Sat' || dow === 'Sun') return `Weekend (${dow})`;
      return 'No ECB Publication (TARGET Closing Day)';
    }

    function legs(res) {
      const day = dataset.rates[res.effectiveRateDate] || {};
      const map = res.source === SOURCE_TREASURY ? { ...day, ...(quarterly[res.effectiveRateDate] || {}) } : day;
      const leg = (code) => String(lookupRate(map, code, base)?.value ?? '?');
      return { numStr: leg(res.to), denStr: leg(res.from) };
    }

    const decorate = (res) => ({ ...res, reason: dateNote(res), ...legs(res) });

    return {
      meta,
      /** The ECB business day a date resolves to. Throws outside the dataset. */
      resolveDay(date) {
        return decorate(core.resolveRate(base, base, { date }));
      },
      resolveRate: (from, to, options) => decorate(core.resolveRate(from, to, options)),
      convert: (amount, from, to, options) => decorate(core.convert(amount, from, to, options)),
      /** Last 90 business days for a daily pair, all quarter ends otherwise. Null without data. */
      rateSeries(from, to) {
        let series = core.rateSeries(from, to);
        if (series.interval === 'business-day' && dailyDates.length > HISTORY_DAYS) {
          series = core.rateSeries(from, to, { startDate: dailyDates[dailyDates.length - HISTORY_DAYS] });
        }
        if (!series.count) return null;
        const minPoint = series.points.find((p) => p.rate === series.min);
        const maxPoint = series.points.find((p) => p.rate === series.max);
        return { ...series, minDate: minPoint.date, maxDate: maxPoint.date };
      },
      inflationAdjust(amount, country, fromYear, toYear) {
        const res = core.inflationAdjust(amount, country, fromYear, toYear);
        const years = Math.abs(res.toYear - res.fromYear);
        const cagrPct = years > 0 ? roundDecimal((Math.pow(res.multiplier, 1 / years) - 1) * 100, 2) : 0;
        return { ...res, cagrPct };
      },
      macroSnapshot: core.macroSnapshot,
      listCountries: core.listCountries
    };
  }

  let engine = null;

  // --- SVG Charting Helpers ---
  function createSvgSparkline(points, width = 680, height = 240, options = {}) {
    if (!points || points.length === 0) return '<svg></svg>';

    const padding = options.padding || { top: 20, right: 30, bottom: 30, left: 60 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const rates = points.map(p => p.rate);
    const minVal = Math.min(...rates);
    const maxVal = Math.max(...rates);
    const range = (maxVal - minVal) || (minVal * 0.01) || 1;
    const yPad = range * 0.05;
    const yMin = minVal - yPad;
    const yMax = maxVal + yPad;
    const ySpan = yMax - yMin;

    const isPositive = points[points.length - 1].rate >= points[0].rate;
    const strokeColor = isPositive ? '#10B981' : '#F43F5E';
    const gradientStart = isPositive ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)';

    const coords = points.map((p, idx) => {
      const x = padding.left + (idx / (points.length - 1)) * chartW;
      const y = padding.top + (1 - (p.rate - yMin) / ySpan) * chartH;
      return { x, y, date: p.date, rate: p.rate };
    });

    const pathData = coords.reduce((acc, c, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)},${c.y.toFixed(1)}`, '');
    const areaData = `${pathData} L ${coords[coords.length - 1].x.toFixed(1)},${(padding.top + chartH).toFixed(1)} L ${coords[0].x.toFixed(1)},${(padding.top + chartH).toFixed(1)} Z`;

    const gradId = `spark-grad-${Math.random().toString(36).substr(2, 9)}`;

    // Grid lines (3 horizontal lines)
    const ySteps = [yMin + ySpan * 0.1, yMin + ySpan * 0.5, yMin + ySpan * 0.9];
    const gridLines = ySteps.map(val => {
      const y = padding.top + (1 - (val - yMin) / ySpan) * chartH;
      return `
        <line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" stroke="#1E293B" stroke-dasharray="3 3" />
        <text x="${padding.left - 8}" y="${y + 4}" fill="#64748B" font-size="10" font-family="ui-monospace, monospace" text-anchor="end">${val.toFixed(4)}</text>
      `;
    }).join('');

    // Date X-axis labels
    const dateLabels = `
      <text x="${padding.left}" y="${height - 8}" fill="#64748B" font-size="10" font-family="ui-monospace, monospace">${points[0].date}</text>
      <text x="${width / 2}" y="${height - 8}" fill="#64748B" font-size="10" font-family="ui-monospace, monospace" text-anchor="middle">${points[Math.floor(points.length / 2)].date}</text>
      <text x="${width - padding.right}" y="${height - 8}" fill="#64748B" font-size="10" font-family="ui-monospace, monospace" text-anchor="end">${points[points.length - 1].date}</text>
    `;

    // Min & Max highlight dots
    const minPoint = coords.reduce((prev, curr) => curr.rate < prev.rate ? curr : prev, coords[0]);
    const maxPoint = coords.reduce((prev, curr) => curr.rate > prev.rate ? curr : prev, coords[0]);

    return `
      <svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${gradientStart}" />
            <stop offset="100%" stop-color="rgba(7, 9, 14, 0.0)" />
          </linearGradient>
        </defs>
        ${gridLines}
        ${dateLabels}
        <path d="${areaData}" fill="url(#${gradId})" />
        <path d="${pathData}" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${minPoint.x.toFixed(1)}" cy="${minPoint.y.toFixed(1)}" r="3" fill="#F43F5E" />
        <circle cx="${maxPoint.x.toFixed(1)}" cy="${maxPoint.y.toFixed(1)}" r="3" fill="#10B981" />
        <circle cx="${coords[coords.length - 1].x.toFixed(1)}" cy="${coords[coords.length - 1].y.toFixed(1)}" r="4" fill="${strokeColor}" stroke="#07090E" stroke-width="2" />
        <line id="spark-crosshair-line" x1="-100" y1="${padding.top}" x2="-100" y2="${padding.top + chartH}" stroke="#38BDF8" stroke-dasharray="2 2" stroke-width="1.5" style="display:none;" />
        <circle id="spark-crosshair-dot" cx="-100" cy="-100" r="4" fill="#38BDF8" stroke="#FFFFFF" stroke-width="1.5" style="display:none;" />
      </svg>
    `;
  }

  function createMiniSparklineSvg(points, width = 120, height = 30) {
    if (!points || points.length < 2) return '';
    const rates = points.map(p => p.rate);
    const min = Math.min(...rates);
    const max = Math.max(...rates);
    const span = (max - min) || 1;
    const pad = 3;
    const w = width - pad * 2;
    const h = height - pad * 2;

    const isPos = rates[rates.length - 1] >= rates[0];
    const color = isPos ? '#10B981' : '#F43F5E';

    const coords = points.map((p, i) => {
      const x = pad + (i / (points.length - 1)) * w;
      const y = pad + (1 - (p.rate - min) / span) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const d = `M ${coords.join(' L ')}`;
    return `
      <svg class="spark-mini-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
        <path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${coords[coords.length - 1].split(',')[0]}" cy="${coords[coords.length - 1].split(',')[1]}" r="2" fill="${color}" />
      </svg>
    `;
  }

  function createCpiBarChartSvg(annualRates, countryName) {
    const years = Object.keys(annualRates).sort();
    if (years.length === 0) return '<svg></svg>';

    const width = 580;
    const height = 210;
    const pad = { top: 25, right: 20, bottom: 25, left: 45 };
    const chartW = width - pad.left - pad.right;
    const chartH = height - pad.top - pad.bottom;

    const values = years.map(y => annualRates[y]);
    const maxVal = Math.max(5, ...values);
    const minVal = Math.min(0, ...values);
    const span = (maxVal - minVal) || 1;

    const zeroY = pad.top + (1 - (0 - minVal) / span) * chartH;
    const target2Y = pad.top + (1 - (2.0 - minVal) / span) * chartH;

    const barWidth = Math.min(36, (chartW / years.length) * 0.7);
    const gap = chartW / years.length;

    const bars = years.map((year, idx) => {
      const val = annualRates[year];
      const x = pad.left + idx * gap + (gap - barWidth) / 2;
      const barY = pad.top + (1 - (Math.max(0, val) - minVal) / span) * chartH;
      const h = Math.abs((val / span) * chartH);
      const isDeflation = val < 0;
      const fill = isDeflation ? '#38BDF8' : val > 5 ? '#F43F5E' : '#F59E0B';

      return `
        <g class="cpi-bar-group" data-year="${year}" data-val="${val}">
          <rect x="${x.toFixed(1)}" y="${(val >= 0 ? barY : zeroY).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${Math.max(2, h).toFixed(1)}" fill="${fill}" rx="2" />
          <text x="${(x + barWidth / 2).toFixed(1)}" y="${height - 8}" fill="#64748B" font-size="10" font-family="ui-monospace, monospace" text-anchor="middle">${year}</text>
          <text x="${(x + barWidth / 2).toFixed(1)}" y="${(val >= 0 ? barY - 4 : zeroY + h + 12).toFixed(1)}" fill="#F1F5F9" font-size="9" font-family="ui-monospace, monospace" font-weight="600" text-anchor="middle">${val > 0 ? '+' : ''}${val.toFixed(1)}%</text>
        </g>
      `;
    }).join('');

    return `
      <svg class="cpi-chart-svg" viewBox="0 0 ${width} ${height}">
        <!-- 2% Target Line -->
        <line x1="${pad.left}" y1="${target2Y.toFixed(1)}" x2="${width - pad.right}" y2="${target2Y.toFixed(1)}" stroke="#10B981" stroke-dasharray="3 3" stroke-width="1.2" />
        <text x="${width - pad.right}" y="${target2Y - 4}" fill="#10B981" font-size="9" font-family="ui-monospace, monospace" text-anchor="end">2.0% CB Target</text>
        <!-- Zero Axis -->
        <line x1="${pad.left}" y1="${zeroY.toFixed(1)}" x2="${width - pad.right}" y2="${zeroY.toFixed(1)}" stroke="#334155" stroke-width="1" />
        ${bars}
      </svg>
    `;
  }

  // --- UI Renderers ---

  function sourceLabel(source) {
    return source === SOURCE_TREASURY
      ? 'U.S. Treasury Reporting Rates of Exchange (quarter end)'
      : 'ECB Euro Foreign Exchange Reference Rates';
  }

  // 1. Matrix View
  function renderCrossMatrix() {
    const matrixDateInput = document.getElementById('matrix-date');
    const requestedDate = (matrixDateInput && matrixDateInput.value) || state.latestDate;
    const badgeEl = document.getElementById('matrix-res-badge');
    const tableWrap = document.getElementById('matrix-table-wrap');
    if (!tableWrap) return;

    let resolution;
    try {
      resolution = engine.resolveDay(requestedDate);
    } catch (err) {
      if (badgeEl) {
        badgeEl.className = 'resolution-banner';
        badgeEl.innerHTML = `<strong>No rates:</strong> ${escapeHtml(err.message)}`;
      }
      tableWrap.innerHTML = '';
      const inspector = document.getElementById('matrix-inspector-container');
      if (inspector) inspector.innerHTML = '';
      return;
    }

    if (badgeEl) {
      const quarterNote = ' Currencies outside the ECB reference set use the latest U.S. Treasury quarter-end rate on or before that day (hover a cell for its date).';
      if (resolution.fallbackDays === 0) {
        badgeEl.className = 'resolution-banner direct';
        badgeEl.innerHTML = `<strong>ECB Business Day:</strong> Rates effective for ${resolution.effectiveRateDate} (0 fallback days).${quarterNote}`;
      } else {
        badgeEl.className = 'resolution-banner';
        badgeEl.innerHTML = `<strong>Backward Resolution:</strong> ${resolution.requestedDate} &rarr; <strong>${resolution.effectiveRateDate}</strong> (${resolution.fallbackDays}d fallback: ${resolution.reason}).${quarterNote}`;
      }
    }

    const groupKey = state.matrixGroup;
    let currencyCodes = CURRENCY_GROUPS[groupKey].codes;
    if (groupKey === 'all' || !currencyCodes.length) {
      currencyCodes = state.currencies.map(c => c.code);
    }

    let html = '<table class="matrix-table" id="fx-matrix-table">';
    html += '<thead><tr><th>Base \\ Quote</th>';
    for (const code of currencyCodes) {
      const flag = CURRENCY_FLAGS[code] || '';
      html += `<th data-code="${code}" title="${code}">${flag} ${code}</th>`;
    }
    html += '</tr></thead><tbody>';

    for (const fromCode of currencyCodes) {
      const fromFlag = CURRENCY_FLAGS[fromCode] || '';
      html += `<tr><td data-row-code="${fromCode}"><strong>${fromFlag} ${fromCode}</strong></td>`;
      for (const toCode of currencyCodes) {
        if (fromCode === toCode) {
          html += `<td class="cell-self" data-from="${fromCode}" data-to="${toCode}">1.0000</td>`;
        } else {
          const isSelected = state.selectedPair.from === fromCode && state.selectedPair.to === toCode;
          let res = null;
          try {
            res = engine.resolveRate(fromCode, toCode, { date: resolution.effectiveRateDate, rateDecimals: 4 });
          } catch {
            // No reference rate for this pair on this date: the cell stays empty instead of showing a guess
          }
          const cellClass = `matrix-cell cell-num ${isSelected ? 'cell-active' : ''}`;
          html += res
            ? `<td class="${cellClass}" data-from="${fromCode}" data-to="${toCode}" data-rate="${res.rate}" title="${res.effectiveRateDate} · ${res.source}">${res.rate.toFixed(4)}</td>`
            : `<td class="${cellClass}" data-from="${fromCode}" data-to="${toCode}" title="No reference rate for this date">&ndash;</td>`;
        }
      }
      html += '</tr>';
    }
    html += '</tbody></table>';
    tableWrap.innerHTML = html;

    // Attach matrix cell hover and click handlers
    attachMatrixEvents();
    renderInspectorCard();
  }

  function attachMatrixEvents() {
    const table = document.getElementById('fx-matrix-table');
    if (!table) return;

    const cells = table.querySelectorAll('td.matrix-cell');
    cells.forEach(cell => {
      cell.addEventListener('mouseenter', () => {
        const toCode = cell.getAttribute('data-to');
        table.querySelectorAll(`td[data-to="${toCode}"]`).forEach(c => c.classList.add('col-hover'));
      });
      cell.addEventListener('mouseleave', () => {
        table.querySelectorAll('td.col-hover').forEach(c => c.classList.remove('col-hover'));
      });
      cell.addEventListener('click', () => {
        const from = cell.getAttribute('data-from');
        const to = cell.getAttribute('data-to');
        state.selectedPair = { from, to };
        table.querySelectorAll('td.cell-active').forEach(c => c.classList.remove('cell-active'));
        cell.classList.add('cell-active');
        renderInspectorCard();
      });
    });
  }

  function renderInspectorCard() {
    const container = document.getElementById('matrix-inspector-container');
    if (!container) return;

    const { from, to } = state.selectedPair;
    const matrixDateInput = document.getElementById('matrix-date');
    const requestedDate = (matrixDateInput && matrixDateInput.value) || state.latestDate;
    let res;
    try {
      res = engine.resolveRate(from, to, { date: requestedDate, rateDecimals: 6 });
    } catch (err) {
      container.innerHTML = `<div class="inspector-card"><div class="inspector-meta"><div class="inspector-pair">${from} &rarr; ${to}</div><div class="inspector-details"><span>${escapeHtml(err.message)}</span></div></div></div>`;
      return;
    }

    const fromMeta = state.currencyMap.get(from) || { name: from };
    const toMeta = state.currencyMap.get(to) || { name: to };

    container.innerHTML = `
      <div class="inspector-card">
        <div class="inspector-meta">
          <div class="inspector-pair">
            ${CURRENCY_FLAGS[from] || ''} ${from} &rarr; ${CURRENCY_FLAGS[to] || ''} ${to}
            <span class="badge badge-cyan">${fromMeta.name} / ${toMeta.name}</span>
          </div>
          <div class="inspector-details">
            <span>Effective Date: <strong>${res.effectiveRateDate}</strong></span>
            <span>Inverse (1 ${to}): <strong>${res.inverseRate.toFixed(6)} ${from}</strong></span>
            <span>Triangulation: <strong>${res.triangulatedVia ? `EUR Cross (${res.numStr} / ${res.denStr})` : 'Direct Base'}</strong></span>
            <span>Date: <strong>${res.fallbackDays === 0 ? res.reason : `${res.fallbackDays}d fallback (${res.reason})`}</strong></span>
            <span>Source: <strong>${sourceLabel(res.source)}</strong></span>
            ${res.pegged.length ? `<span>Statutory peg: <strong>${res.pegged.join(', ')}</strong></span>` : ''}
          </div>
        </div>
        <div class="inspector-rate">
          1 ${from} = ${res.rate.toFixed(6)} ${to}
        </div>
        <div class="inspector-actions">
          <button class="btn btn-primary" id="btn-inspect-sparkline">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            Open in Sparklines
          </button>
          <button class="btn" id="btn-inspect-convert">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="12" y1="6" x2="12" y2="18"/></svg>
            Convert in Calculator
          </button>
        </div>
      </div>
    `;

    document.getElementById('btn-inspect-sparkline')?.addEventListener('click', () => {
      state.sparklineFrom = from;
      state.sparklineTo = to;
      switchTab('sparkline');
    });

    document.getElementById('btn-inspect-convert')?.addEventListener('click', () => {
      state.convertFrom = from;
      state.convertTo = to;
      switchTab('converter');
    });
  }

  // 2. Rate History View
  function renderSparklineTerminal() {
    const from = state.sparklineFrom;
    const to = state.sparklineTo;

    // Update selectors
    const fromSel = document.getElementById('sparkline-from');
    const toSel = document.getElementById('sparkline-to');
    if (fromSel && fromSel.value !== from) fromSel.value = from;
    if (toSel && toSel.value !== to) toSel.value = to;

    const series = engine.rateSeries(from, to);
    const chartWrapEl = document.getElementById('sparkline-chart-wrap');
    const subtitleEl = document.getElementById('chart-pair-subtitle');
    if (!series) {
      for (const id of ['kpi-latest-rate', 'kpi-high-rate', 'kpi-low-rate', 'kpi-change-rate']) {
        const el = document.getElementById(id);
        if (el) el.textContent = '--';
      }
      if (subtitleEl) subtitleEl.textContent = 'No reference rates for this pair';
      if (chartWrapEl) chartWrapEl.innerHTML = `<div class="panel-subtitle" style="padding:24px;">No reference rates are published for ${from} / ${to}.</div>`;
      renderWatchlistTable();
      return;
    }
    if (subtitleEl) {
      subtitleEl.textContent = series.interval === 'business-day'
        ? `ECB reference rates, last ${series.count} business days (${series.startDate} to ${series.endDate}) · Hover for crosshair`
        : `U.S. Treasury quarter-end rates, ${series.count} quarters (${series.startDate} to ${series.endDate}) · Hover for crosshair`;
    }

    // Render KPI Cards
    const latestRateEl = document.getElementById('kpi-latest-rate');
    const highRateEl = document.getElementById('kpi-high-rate');
    const lowRateEl = document.getElementById('kpi-low-rate');
    const changeRateEl = document.getElementById('kpi-change-rate');

    if (latestRateEl) latestRateEl.textContent = series.last.toFixed(4);
    if (highRateEl) {
      highRateEl.textContent = series.max.toFixed(4);
      document.getElementById('kpi-high-date').textContent = `on ${series.maxDate}`;
    }
    if (lowRateEl) {
      lowRateEl.textContent = series.min.toFixed(4);
      document.getElementById('kpi-low-date').textContent = `on ${series.minDate}`;
    }
    if (changeRateEl) {
      const isPos = series.changePct >= 0;
      changeRateEl.className = `kpi-value num ${isPos ? 'badge-emerald' : 'badge-rose'}`;
      changeRateEl.textContent = `${isPos ? '+' : ''}${series.changePct.toFixed(2)}%`;
      document.getElementById('kpi-mean-val').textContent = `Mean: ${series.mean.toFixed(4)}`;
    }

    // Render Main Chart
    const titleEl = document.getElementById('chart-pair-title');
    if (titleEl) {
      const fromMeta = state.currencyMap.get(from) || { name: from };
      const toMeta = state.currencyMap.get(to) || { name: to };
      titleEl.innerHTML = `${CURRENCY_FLAGS[from] || ''} ${from} / ${CURRENCY_FLAGS[to] || ''} ${to} &middot; <span style="font-weight:400; color:var(--text-secondary);">${fromMeta.name} to ${toMeta.name}</span>`;
    }

    const chartWrap = document.getElementById('sparkline-chart-wrap');
    if (chartWrap) {
      chartWrap.innerHTML = createSvgSparkline(series.points, 880, 280);
      attachChartCrosshair(chartWrap, series.points);
    }

    renderWatchlistTable();
  }

  function attachChartCrosshair(container, points) {
    const svg = container.querySelector('svg');
    const tooltip = document.getElementById('sparkline-tooltip');
    const line = container.querySelector('#spark-crosshair-line');
    const dot = container.querySelector('#spark-crosshair-dot');
    if (!svg || !tooltip || !line || !dot) return;

    const padLeft = 60;
    const padRight = 30;
    const chartW = 880 - padLeft - padRight;
    const padTop = 20;
    const chartH = 280 - padTop - 30;

    const rates = points.map(p => p.rate);
    const minVal = Math.min(...rates);
    const maxVal = Math.max(...rates);
    const range = (maxVal - minVal) || 1;
    const yMin = minVal - range * 0.05;
    const yMax = maxVal + range * 0.05;
    const ySpan = yMax - yMin;

    function handleMove(e) {
      const rect = svg.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const mouseX = clientX - rect.left;
      const scaleX = 880 / rect.width;
      const svgX = mouseX * scaleX;

      if (svgX < padLeft || svgX > 880 - padRight) {
        line.style.display = 'none';
        dot.style.display = 'none';
        tooltip.style.opacity = '0';
        return;
      }

      const fraction = (svgX - padLeft) / chartW;
      const index = Math.min(points.length - 1, Math.max(0, Math.round(fraction * (points.length - 1))));
      const pt = points[index];

      const x = padLeft + (index / (points.length - 1)) * chartW;
      const y = padTop + (1 - (pt.rate - yMin) / ySpan) * chartH;

      line.setAttribute('x1', x);
      line.setAttribute('x2', x);
      line.style.display = 'block';

      dot.setAttribute('cx', x);
      dot.setAttribute('cy', y);
      dot.style.display = 'block';

      // Tooltip position
      const domX = (x / 880) * rect.width;
      const domY = (y / 280) * rect.height;

      tooltip.style.left = `${domX}px`;
      tooltip.style.top = `${domY}px`;
      tooltip.style.opacity = '1';

      const diffFromStart = (((pt.rate - points[0].rate) / points[0].rate) * 100);
      const isPos = diffFromStart >= 0;

      tooltip.innerHTML = `
        <div class="chart-tooltip-date">${pt.date} (${getDayOfWeekName(pt.date)})</div>
        <div class="chart-tooltip-rate">${pt.rate.toFixed(5)}</div>
        <div class="chart-tooltip-diff" style="color:${isPos ? '#10B981' : '#F43F5E'}">
          ${isPos ? '+' : ''}${diffFromStart.toFixed(2)}% vs first point
        </div>
      `;
    }

    svg.addEventListener('mousemove', handleMove);
    svg.addEventListener('touchmove', handleMove, { passive: true });
    svg.addEventListener('mouseleave', () => {
      line.style.display = 'none';
      dot.style.display = 'none';
      tooltip.style.opacity = '0';
    });
  }

  function renderWatchlistTable() {
    const tableBody = document.getElementById('watchlist-tbody');
    if (!tableBody) return;

    const base = state.sparklineFrom;
    const query = state.watchlistSearch.toLowerCase().trim();

    let items = state.currencies
      .filter(c => c.code !== base)
      .map(c => {
        let series = null;
        try {
          series = engine.rateSeries(base, c.code);
        } catch {
          // unknown pair: left out below
        }
        if (!series) return null;
        return {
          code: c.code,
          name: c.name,
          symbol: c.symbol,
          flag: CURRENCY_FLAGS[c.code] || '',
          series,
          last: series.last,
          changePct: series.changePct,
          min: series.min,
          max: series.max
        };
      })
      .filter(Boolean);

    if (query) {
      items = items.filter(it => it.code.toLowerCase().includes(query) || it.name.toLowerCase().includes(query));
    }

    // Sort
    const { col, asc } = state.watchlistSort;
    items.sort((a, b) => {
      let va = a[col];
      let vb = b[col];
      if (typeof va === 'string') return asc ? va.localeCompare(vb) : vb.localeCompare(va);
      return asc ? va - vb : vb - va;
    });

    tableBody.innerHTML = items.map(it => {
      const isSelected = it.code === state.sparklineTo;
      const isPos = it.changePct >= 0;
      const sparkSvg = createMiniSparklineSvg(it.series.points, 120, 28);

      return `
        <tr class="watchlist-row ${isSelected ? 'selected' : ''}" data-code="${it.code}">
          <td>
            <div class="currency-cell">
              <span class="currency-flag">${it.flag}</span>
              <div>
                <div class="currency-code">${it.code}</div>
                <div class="currency-name">${it.name}</div>
              </div>
            </div>
          </td>
          <td class="cell-num num"><strong>${it.last.toFixed(4)}</strong></td>
          <td class="cell-num num">
            <span class="badge ${isPos ? 'badge-emerald' : 'badge-rose'}">
              ${isPos ? '+' : ''}${it.changePct.toFixed(2)}%
            </span>
          </td>
          <td class="cell-num num" style="color:var(--text-muted); font-size:11px;">
            ${it.min.toFixed(4)} &ndash; ${it.max.toFixed(4)}
          </td>
          <td>${sparkSvg}</td>
        </tr>
      `;
    }).join('');

    tableBody.querySelectorAll('tr.watchlist-row').forEach(row => {
      row.addEventListener('click', () => {
        state.sparklineTo = row.getAttribute('data-code');
        renderSparklineTerminal();
      });
    });
  }

  // 3. Converter View
  function renderConverter() {
    const amountInput = document.getElementById('convert-amount');
    const fromSel = document.getElementById('convert-from');
    const toSel = document.getElementById('convert-to');
    const dateInput = document.getElementById('convert-date');
    const decimalsSel = document.getElementById('convert-decimals');
    const roundingSel = document.getElementById('convert-rounding');

    const amount = parseFloat(amountInput?.value) || 0;
    const from = fromSel?.value || 'EUR';
    const to = toSel?.value || 'USD';
    const date = dateInput?.value || state.latestDate;
    const parsedDecimals = parseInt(decimalsSel?.value, 10);
    const decimals = Number.isInteger(parsedDecimals) ? parsedDecimals : 4;
    const roundingMode = roundingSel?.value || 'half-even';

    state.convertAmount = amount;
    state.convertFrom = from;
    state.convertTo = to;
    state.convertDate = date;
    state.convertDecimals = decimals;
    state.convertRounding = roundingMode;

    const resBoxEl = document.getElementById('converter-result-box');
    const auditCardEl = document.getElementById('converter-audit-trail');
    let res;
    try {
      res = engine.convert(amount, from, to, { date, decimals, roundingMode });
    } catch (err) {
      if (resBoxEl) resBoxEl.innerHTML = `<div class="result-from">No conversion</div><div class="result-rate-line"><span>${escapeHtml(err.message)}</span></div>`;
      if (auditCardEl) auditCardEl.innerHTML = '';
      return;
    }
    const quarterlyRate = res.source === SOURCE_TREASURY;

    // Update Result Box
    const resBox = document.getElementById('converter-result-box');
    if (resBox) {
      const fromMeta = state.currencyMap.get(from) || { symbol: from };
      const toMeta = state.currencyMap.get(to) || { symbol: to };

      resBox.innerHTML = `
        <div class="result-from">
          ${amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} ${from} (${fromMeta.symbol}) &equals;
        </div>
        <div class="result-to">
          ${res.converted.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${toMeta.symbol} ${to}
        </div>
        <div class="result-rate-line">
          <span>1 ${from} = <strong>${res.rate.toFixed(decimals)} ${to}</strong></span>
          <span>1 ${to} = <strong>${res.inverseRate.toFixed(decimals)} ${from}</strong></span>
          <span class="badge ${res.fallbackDays === 0 ? 'badge-emerald' : 'badge-amber'}">
            ${res.fallbackDays === 0 ? 'Direct Date' : `${res.fallbackDays}d Fallback (${res.reason})`}
          </span>
        </div>
      `;
    }

    // Render Audit Trail Card
    const auditCard = document.getElementById('converter-audit-trail');
    if (auditCard) {
      const isSame = from === to;
      const isDirectBase = from === 'EUR' || to === 'EUR';

      let step1Desc;
      if (quarterlyRate) {
        step1Desc = `At least one of the two currencies is not an ECB reference currency. Both legs are taken from the same U.S. Treasury quarter end: <code>${res.effectiveRateDate}</code>, ${res.fallbackDays} day(s) before <code>${res.requestedDate}</code>. A quarter-end rate is used for at most 120 days.`;
      } else if (res.fallbackDays > 0) {
        step1Desc = `The ECB published no reference rates on <code>${res.requestedDate}</code> (${res.reason}). The rates of the last business day before it apply: <code>${res.effectiveRateDate}</code>, ${res.fallbackDays} day(s) back.`;
      } else {
        step1Desc = `<code>${res.effectiveRateDate}</code> is an ECB business day with published reference rates.`;
      }
      if (res.pegged.length) {
        step1Desc += ` ${res.pegged.join(', ')}: derived from the statutory peg to its anchor currency.`;
      }

      let step2Math = '';
      if (isSame) {
        step2Math = `From and To currencies are identical (${from} == ${to}). Rate is unity (1.000000).`;
      } else if (from === 'EUR') {
        step2Math = `Direct Base Quote: 1 EUR = ${res.numStr} ${to}`;
      } else if (to === 'EUR') {
        step2Math = `Inverse Base Quote: 1 ${from} = 1 / ${res.denStr} EUR`;
      } else {
        step2Math = `Cross Rate Formula = Rate(EUR &rarr; ${to}) / Rate(EUR &rarr; ${from})<br>` +
                    `= ${res.numStr} / ${res.denStr} = <strong>${res.rate.toFixed(decimals)}</strong>`;
      }

      let step3Math = `Using arbitrary-precision integer scaling: (Amount &times; Numerator) / Denominator.<br>` +
                      `Rounding applied: <code>${roundingMode}</code> to <strong>${decimals} decimal places</strong>.<br>` +
                      `The amount is multiplied before the single division, so no intermediate rounding occurs.`;

      auditCard.innerHTML = `
        <div class="panel-title" style="margin-bottom:12px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
          Audit-Grade Derivation Trail
        </div>

        <div class="audit-step">
          <div class="step-num">1</div>
          <div class="step-content">
            <div class="step-title">Rate Date</div>
            <div style="font-size:12px; color:var(--text-secondary);">${step1Desc}</div>
          </div>
        </div>

        <div class="audit-step">
          <div class="step-num">2</div>
          <div class="step-content">
            <div class="step-title">Triangular EUR Intermediate Cross Rate</div>
            <div class="step-math">${step2Math}</div>
          </div>
        </div>

        <div class="audit-step">
          <div class="step-num">3</div>
          <div class="step-content">
            <div class="step-title">Scaled BigInt Rational Computation & Rounding</div>
            <div class="step-math">${step3Math}</div>
          </div>
        </div>

        <div class="audit-step">
          <div class="step-num">4</div>
          <div class="step-content">
            <div class="step-title">Source Attribution & Legal Notice</div>
            <div style="font-size:11px; color:var(--text-muted); font-family:var(--font-mono);">
              Source: ${quarterlyRate
                ? 'U.S. Department of the Treasury, Bureau of the Fiscal Service: Treasury Reporting Rates of Exchange (public domain).'
                : 'European Central Bank: Euro foreign exchange reference rates. Free reuse with attribution.'}
              Reference rates for information only, not transaction rates.
            </div>
          </div>
        </div>
      `;
    }
  }

  // 4. Macro & CPI View
  function renderMacroSection() {
    renderMacroKpis();
    renderCpiCalculator();
    renderMacroTable();
  }

  function renderMacroKpis() {
    const list = state.macroList;
    if (!list || list.length === 0) return;

    // Aggregates such as "World" or "Euro area" contain the countries: they are counted separately
    const countries = list.filter(c => !c.aggregate);
    const totalGdp = countries.reduce((sum, c) => sum + (c.gdpUsd || 0), 0);
    const yearCounts = new Map();
    for (const c of countries) {
      if (c.latestCpiPct !== null) yearCounts.set(c.latestYear, (yearCounts.get(c.latestYear) || 0) + 1);
    }
    const cpiYear = [...yearCounts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
    const withCpi = countries
      .filter(c => c.latestCpiPct !== null && c.latestYear === cpiYear)
      .sort((a, b) => b.latestCpiPct - a.latestCpiPct);
    if (withCpi.length === 0) return;
    const mid = Math.floor(withCpi.length / 2);
    const medianCpi = withCpi.length % 2 ? withCpi[mid].latestCpiPct : (withCpi[mid - 1].latestCpiPct + withCpi[mid].latestCpiPct) / 2;
    const highestCpi = withCpi[0];
    const lowestCpi = withCpi[withCpi.length - 1];
    const signed = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;

    const kpiWrap = document.getElementById('macro-kpis-wrap');
    if (kpiWrap) {
      kpiWrap.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Coverage</div>
          <div class="kpi-value">${countries.length} Countries</div>
          <div class="kpi-sub">plus ${list.length - countries.length} regional and income aggregates</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Combined GDP of the Countries</div>
          <div class="kpi-value num">$${(totalGdp / 1e12).toFixed(2)} Trillion</div>
          <div class="kpi-sub">Current USD, latest year per country</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Median ${cpiYear} Inflation</div>
          <div class="kpi-value num ${medianCpi > 4 ? 'badge-amber' : 'badge-emerald'}">${medianCpi.toFixed(2)}%</div>
          <div class="kpi-sub">Annual CPI rate, ${withCpi.length} countries</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Highest ${cpiYear} Inflation</div>
          <div class="kpi-value num badge-rose" style="font-size:18px;">
            ${highestCpi.name} (${signed(highestCpi.latestCpiPct)})
          </div>
          <div class="kpi-sub">Lowest: ${lowestCpi.name} (${signed(lowestCpi.latestCpiPct)})</div>
        </div>
      `;
    }
  }

  function renderCpiCalculator() {
    const amountInput = document.getElementById('cpi-amount');
    const countrySel = document.getElementById('cpi-country');
    const fromYearSel = document.getElementById('cpi-from-year');
    const toYearSel = document.getElementById('cpi-to-year');

    const amount = parseFloat(amountInput?.value) || 1000;
    const countryIso2 = countrySel?.value || 'US';
    const displayEl = document.getElementById('cpi-result-display');
    const chartWrap = document.getElementById('cpi-chart-wrap');

    let res;
    let snapshot;
    try {
      snapshot = engine.macroSnapshot(countryIso2);
      // The year lists follow the country: every economy has its own CPI coverage
      if (state.cpiCountry !== countryIso2 || !fromYearSel?.options.length) {
        const years = Object.keys(snapshot.cpiInflationAnnual || {}).map(Number).sort((a, b) => a - b);
        const options = years.map(y => `<option value="${y}">${y}</option>`).join('');
        if (fromYearSel) fromYearSel.innerHTML = options;
        if (toYearSel) toYearSel.innerHTML = options;
        if (years.length) {
          const last = years[years.length - 1];
          if (toYearSel) toYearSel.value = String(last);
          if (fromYearSel) fromYearSel.value = String(Math.max(years[0], last - CPI_CHART_YEARS));
        }
      }
      state.cpiCountry = countryIso2;
      const fromYear = parseInt(fromYearSel?.value, 10);
      const toYear = parseInt(toYearSel?.value, 10);
      state.cpiAmount = amount;
      state.cpiFromYear = fromYear;
      state.cpiToYear = toYear;
      res = engine.inflationAdjust(amount, countryIso2, fromYear, toYear);
    } catch (err) {
      if (displayEl) displayEl.innerHTML = `<div style="font-size:12px; color:var(--text-muted); font-family:var(--font-mono);">${escapeHtml(err.message)}</div>`;
      if (chartWrap) chartWrap.innerHTML = '';
      return;
    }
    const unit = res.currency || '';

    if (displayEl) {
      const isPos = res.cumulativeInflationPct >= 0;
      displayEl.innerHTML = `
        <div style="font-size:12px; color:var(--text-muted); font-family:var(--font-mono);">
          Purchasing Power Equivalence in ${res.countryName} (${res.country}):
        </div>
        <div style="font-size:24px; font-weight:800; color:var(--color-cyan); font-family:var(--font-mono);">
          ${amount.toLocaleString()} ${unit} (${res.fromYear}) &equals; ${res.adjustedAmount.toLocaleString()} ${unit} (${res.toYear})
        </div>
        <div style="display:flex; gap:12px; flex-wrap:wrap; font-size:12px; font-family:var(--font-mono); margin-top:4px;">
          <span>Cumulative Inflation: <strong class="${isPos ? 'badge-amber' : 'badge-emerald'}">${isPos ? '+' : ''}${res.cumulativeInflationPct.toFixed(2)}%</strong></span>
          <span>Annual CAGR: <strong>${res.cagrPct.toFixed(2)}% / yr</strong></span>
          <span>Multiplier: <strong>&times;${res.multiplier}</strong></span>
        </div>
      `;
    }

    // Chart: the most recent years of the series
    if (chartWrap) {
      const all = snapshot.cpiInflationAnnual || {};
      const recent = Object.fromEntries(Object.keys(all).sort().slice(-CPI_CHART_YEARS).map(y => [y, all[y]]));
      chartWrap.innerHTML = createCpiBarChartSvg(recent, res.countryName);
    }
  }

  function renderMacroTable() {
    const tbody = document.getElementById('macro-tbody');
    if (!tbody) return;

    const search = state.macroSearch.toLowerCase().trim();
    const region = state.macroRegion;

    let items = state.macroList.filter(item => {
      if (region === 'countries') {
        if (item.aggregate) return false;
      } else if (region === 'aggregates') {
        if (!item.aggregate) return false;
      } else if (region !== 'all' && item.region !== region) {
        return false;
      }
      if (search) {
        const match = item.name.toLowerCase().includes(search) ||
                      item.iso2.toLowerCase().includes(search) ||
                      item.iso3.toLowerCase().includes(search) ||
                      (item.currency || '').toLowerCase().includes(search);
        if (!match) return false;
      }
      return true;
    });

    // Sort
    const { col, asc } = state.macroSort;
    items.sort((a, b) => {
      const va = col === 'cpi' ? a.latestCpiPct : a[col];
      const vb = col === 'cpi' ? b.latestCpiPct : b[col];
      // Missing values always sort to the end, whatever the direction
      const missingA = va === null || va === undefined;
      const missingB = vb === null || vb === undefined;
      if (missingA || missingB) return Number(missingA) - Number(missingB);
      if (typeof va === 'string') return asc ? va.localeCompare(vb) : vb.localeCompare(va);
      return asc ? va - vb : vb - va;
    });

    tbody.innerHTML = items.map(m => {
      const flag = iso2ToFlag(m.iso2);
      const cpi = m.latestCpiPct;
      const cpiColor = cpi === null ? 'badge-muted' : cpi > 4 ? 'badge-rose' : cpi > 2 ? 'badge-amber' : 'badge-emerald';
      const missing = '<span style="color:var(--text-muted);">n/a</span>';

      const gdpFormatted = m.gdpUsd === null ? missing
        : m.gdpUsd >= 1e12 ? `$${(m.gdpUsd / 1e12).toFixed(2)} T`
        : `$${(m.gdpUsd / 1e9).toFixed(1)} B`;

      const popFormatted = m.population === null ? missing
        : m.population >= 1e6 ? `${(m.population / 1e6).toFixed(1)} M`
        : m.population.toLocaleString();

      return `
        <tr class="macro-row" data-iso2="${m.iso2}">
          <td>
            <div class="currency-cell">
              <span class="currency-flag">${flag}</span>
              <div>
                <div class="currency-code">${m.name}</div>
                <div class="currency-name">${m.iso2} &middot; ${m.iso3}${m.aggregate ? ' &middot; aggregate' : ''}</div>
              </div>
            </div>
          </td>
          <td style="color:var(--text-secondary); font-size:11px;">${m.region}</td>
          <td>${m.currency ? `<span class="badge badge-muted">${m.currency}</span>` : ''}</td>
          <td class="cell-num num align-right" title="${m.gdpYear ?? ''}"><strong>${gdpFormatted}</strong></td>
          <td class="cell-num num align-right" title="${m.gdpYear ?? ''}">${m.gdpPerCapitaUsd === null ? missing : `$${m.gdpPerCapitaUsd.toLocaleString()}`}</td>
          <td class="cell-num num align-right" title="${m.populationYear ?? ''}">${popFormatted}</td>
          <td class="cell-num num align-right">
            <span class="badge ${cpiColor}">
              ${cpi !== null ? `${cpi > 0 ? '+' : ''}${cpi.toFixed(1)}% (${m.latestYear})` : 'n/a'}
            </span>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr.macro-row').forEach(row => {
      row.addEventListener('click', () => {
        const iso2 = row.getAttribute('data-iso2');
        const cpiSel = document.getElementById('cpi-country');
        if (cpiSel && [...cpiSel.options].some(o => o.value === iso2)) {
          cpiSel.value = iso2;
          renderCpiCalculator();
          document.getElementById('cpi-calculator-panel')?.scrollIntoView({ behavior: 'smooth' });
        }
      });
    });
  }

  // --- Tab Navigation ---
  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
    });
    document.querySelectorAll('.tab-pane').forEach(pane => {
      pane.classList.toggle('active', pane.id === `pane-${tabId}`);
    });
    window.location.hash = `#${tabId}`;

    if (tabId === 'matrix') renderCrossMatrix();
    else if (tabId === 'sparkline') renderSparklineTerminal();
    else if (tabId === 'converter') renderConverter();
    else if (tabId === 'macro') renderMacroSection();
  }

  // --- Data Initialization ---
  // The dataset ships gzip-compressed. Some static servers decompress .gz on the way, so the
  // first two bytes decide whether the browser still has to.
  async function parseDatasetBytes(buffer) {
    const bytes = new Uint8Array(buffer);
    let text;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      text = await new Response(stream).text();
    } else {
      text = new TextDecoder().decode(bytes);
    }
    return JSON.parse(text);
  }

  async function loadSeedData() {
    const candidateUrls = [
      './data/fx-world.json.gz',
      '../data/fx-world.json.gz',
      '../data/seed.json'
    ];

    let loadedData = null;
    let fetchError = null;

    for (const url of candidateUrls) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          loadedData = await parseDatasetBytes(await res.arrayBuffer());
          break;
        }
      } catch (err) {
        fetchError = err;
      }
    }

    if (!loadedData) {
      console.warn('Could not load the dataset. Showing fallback UI.', fetchError);
      showFallbackModal();
      return;
    }

    initApplication(loadedData);
  }

  function initApplication(dataset) {
    state.data = dataset;
    state.currencies = dataset.currencies || [];
    state.currencyMap = new Map();
    for (const c of state.currencies) {
      state.currencyMap.set(c.code.toUpperCase(), c);
    }

    // Populate all currencies into CURRENCY_GROUPS.all
    CURRENCY_GROUPS.all.codes = state.currencies.map(c => c.code);

    engine = createTerminalEngine(dataset);
    state.meta = engine.meta;
    state.sortedDates = Object.keys(dataset.rates || {}).sort();
    state.earliestDate = state.meta.earliestDate;
    state.latestDate = state.meta.latestDate;
    state.macroList = engine.listCountries();

    // Update Header Status Info
    const meta = state.meta;
    const statusPill = document.getElementById('header-status-pill');
    if (statusPill) {
      statusPill.innerHTML = `
        <span class="live-pulse"></span>
        <span>${meta.currencyCount} Currencies &middot; ECB: ${meta.businessDays} business days (${meta.earliestDate} &rarr; ${meta.latestDate}) &middot; U.S. Treasury: ${meta.treasuryQuarters} quarters (to ${meta.latestQuarter})</span>
      `;
    }
    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText('tab-badge-macro', `${meta.countryCount} Countries`);
    setText('matrix-group-all', `All ${meta.currencyCount} Currencies`);
    setText('watchlist-title', `${meta.currencyCount}-Currency Watchlist`);
    setText('macro-table-title', `${meta.countryCount} Countries and ${meta.aggregateCount} Aggregates`);

    // Populate UI Dropdowns
    populateDropdowns();

    // Attach Listeners
    attachGlobalListeners();

    // Check URL hash for initial tab
    const hash = window.location.hash.replace('#', '');
    if (['matrix', 'sparkline', 'converter', 'macro'].includes(hash)) {
      switchTab(hash);
    } else {
      switchTab('matrix');
    }

    // Hide modal if open
    document.getElementById('offline-modal')?.classList.add('hidden');
  }

  function populateDropdowns() {
    // 1. Matrix Date
    const matrixDateInput = document.getElementById('matrix-date');
    if (matrixDateInput) {
      matrixDateInput.value = state.latestDate;
      matrixDateInput.min = state.earliestDate;
    }
    // Example dates come from the dataset: the last Sunday and the last New Year's Day it covers
    let sunday = state.latestDate;
    while (getDayOfWeekName(sunday) !== 'Sun') sunday = stepBackDate(sunday, 1);
    const newYear = `${state.latestDate.slice(0, 4)}-01-01`;
    state.presets = { latest: state.latestDate, weekend: sunday, newYear };
    const setLabel = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setLabel('btn-preset-latest', `Latest (${state.latestDate})`);
    setLabel('btn-preset-weekend', `Weekend (Sun ${sunday})`);
    setLabel('btn-preset-newyear', `New Year's Day (${newYear})`);

    // 2. Sparkline Selectors
    const sparkFrom = document.getElementById('sparkline-from');
    const sparkTo = document.getElementById('sparkline-to');
    if (sparkFrom && sparkTo) {
      const optionsHtml = state.currencies.map(c => {
        const flag = CURRENCY_FLAGS[c.code] || '';
        return `<option value="${c.code}">${flag} ${c.code} - ${c.name}</option>`;
      }).join('');
      sparkFrom.innerHTML = optionsHtml;
      sparkTo.innerHTML = optionsHtml;
      sparkFrom.value = 'EUR';
      sparkTo.value = 'USD';
    }

    // 3. Converter Selectors
    const convFrom = document.getElementById('convert-from');
    const convTo = document.getElementById('convert-to');
    const convDate = document.getElementById('convert-date');
    if (convFrom && convTo) {
      const optionsHtml = state.currencies.map(c => {
        const flag = CURRENCY_FLAGS[c.code] || '';
        return `<option value="${c.code}">${flag} ${c.code} - ${c.name}</option>`;
      }).join('');
      convFrom.innerHTML = optionsHtml;
      convTo.innerHTML = optionsHtml;
      convFrom.value = 'EUR';
      convTo.value = 'USD';
    }
    if (convDate) {
      convDate.value = state.latestDate;
      convDate.min = state.earliestDate;
    }

    // 4. CPI Calculator Selectors
    const cpiCountry = document.getElementById('cpi-country');
    if (cpiCountry) {
      // Only economies with a CPI series can be calculated
      cpiCountry.innerHTML = state.macroList.filter(m => m.latestCpiPct !== null).map(m => {
        const flag = m.aggregate ? '🌐' : iso2ToFlag(m.iso2);
        return `<option value="${m.iso2}">${flag} ${escapeHtml(m.name)}${m.currency ? ` (${m.currency})` : ''}</option>`;
      }).join('');
      cpiCountry.value = 'US';
      state.cpiCountry = null;
    }

    // 5. Macro Region Selector
    const macroRegionSel = document.getElementById('macro-region-filter');
    if (macroRegionSel) {
      const regions = [...new Set(state.macroList.filter(m => !m.aggregate).map(m => m.region))].sort();
      macroRegionSel.innerHTML =
        `<option value="countries">Countries (${state.meta.countryCount})</option>` +
        `<option value="aggregates">Aggregates (${state.meta.aggregateCount})</option>` +
        '<option value="all">Countries and Aggregates</option>' +
        regions.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
      macroRegionSel.value = state.macroRegion;
    }
  }

  function attachGlobalListeners() {
    // Tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        switchTab(btn.getAttribute('data-tab'));
      });
    });

    // Matrix Group Selector
    const matrixGroupSel = document.getElementById('matrix-group-select');
    matrixGroupSel?.addEventListener('change', (e) => {
      state.matrixGroup = e.target.value;
      renderCrossMatrix();
    });

    // Matrix Date Picker
    const matrixDateInput = document.getElementById('matrix-date');
    matrixDateInput?.addEventListener('input', () => {
      renderCrossMatrix();
    });

    // Matrix Preset Buttons
    document.getElementById('btn-preset-latest')?.addEventListener('click', () => {
      if (matrixDateInput) matrixDateInput.value = state.latestDate;
      renderCrossMatrix();
    });
    document.getElementById('btn-preset-weekend')?.addEventListener('click', () => {
      // a Sunday resolves to the Friday before it
      if (matrixDateInput) matrixDateInput.value = state.presets.weekend;
      renderCrossMatrix();
    });
    document.getElementById('btn-preset-newyear')?.addEventListener('click', () => {
      // New Year's Day is a TARGET closing day and resolves to the last business day of the old year
      if (matrixDateInput) matrixDateInput.value = state.presets.newYear;
      renderCrossMatrix();
    });

    // Sparkline Selectors
    document.getElementById('sparkline-from')?.addEventListener('change', (e) => {
      state.sparklineFrom = e.target.value;
      renderSparklineTerminal();
    });
    document.getElementById('sparkline-to')?.addEventListener('change', (e) => {
      state.sparklineTo = e.target.value;
      renderSparklineTerminal();
    });
    document.getElementById('btn-spark-swap')?.addEventListener('click', () => {
      const tmp = state.sparklineFrom;
      state.sparklineFrom = state.sparklineTo;
      state.sparklineTo = tmp;
      renderSparklineTerminal();
    });

    // Watchlist Search
    document.getElementById('watchlist-search')?.addEventListener('input', (e) => {
      state.watchlistSearch = e.target.value;
      renderWatchlistTable();
    });

    // Watchlist Sort Headers
    document.querySelectorAll('th[data-watchlist-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.getAttribute('data-watchlist-sort');
        if (state.watchlistSort.col === col) {
          state.watchlistSort.asc = !state.watchlistSort.asc;
        } else {
          state.watchlistSort.col = col;
          state.watchlistSort.asc = true;
        }
        renderWatchlistTable();
      });
    });

    // Converter Form Inputs
    const convInputs = ['convert-amount', 'convert-from', 'convert-to', 'convert-date', 'convert-decimals', 'convert-rounding'];
    convInputs.forEach(id => {
      document.getElementById(id)?.addEventListener('input', renderConverter);
      document.getElementById(id)?.addEventListener('change', renderConverter);
    });

    document.getElementById('btn-conv-swap')?.addEventListener('click', () => {
      const fromSel = document.getElementById('convert-from');
      const toSel = document.getElementById('convert-to');
      if (fromSel && toSel) {
        const tmp = fromSel.value;
        fromSel.value = toSel.value;
        toSel.value = tmp;
        renderConverter();
      }
    });

    // CPI Calculator Form Inputs
    const cpiInputs = ['cpi-amount', 'cpi-country', 'cpi-from-year', 'cpi-to-year'];
    cpiInputs.forEach(id => {
      document.getElementById(id)?.addEventListener('input', renderCpiCalculator);
      document.getElementById(id)?.addEventListener('change', renderCpiCalculator);
    });

    // Macro Table Filters
    document.getElementById('macro-search')?.addEventListener('input', (e) => {
      state.macroSearch = e.target.value;
      renderMacroTable();
    });
    document.getElementById('macro-region-filter')?.addEventListener('change', (e) => {
      state.macroRegion = e.target.value;
      renderMacroTable();
    });

    // Macro Sort Headers
    document.querySelectorAll('th[data-macro-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.getAttribute('data-macro-sort');
        if (state.macroSort.col === col) {
          state.macroSort.asc = !state.macroSort.asc;
        } else {
          state.macroSort.col = col;
          state.macroSort.asc = false;
        }
        renderMacroTable();
      });
    });
  }

  // Fallback modal for local file:// loading or network failure
  function showFallbackModal() {
    const modal = document.getElementById('offline-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    const fileInput = document.getElementById('modal-file-input');
    const dropzone = document.getElementById('modal-dropzone');

    dropzone?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) readFile(file);
    });

    dropzone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file) readFile(file);
    });

    document.getElementById('offline-dismiss')?.addEventListener('click', () => {
      document.getElementById('offline-modal')?.classList.add('hidden');
    });

    function readFile(file) {
      file.arrayBuffer()
        .then(parseDatasetBytes)
        .then(initApplication)
        .catch((err) => alert('Could not read the dataset file: ' + err.message));
    }
  }

  // Bootstrap when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadSeedData);
  } else {
    loadSeedData();
  }
})();
