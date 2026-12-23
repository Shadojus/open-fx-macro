/**
 * Open FX Macro — Dark-Instrument Central-Bank Terminal
 * Zero external dependencies. Pure vanilla ES2022+ JavaScript.
 * Provides:
 *   1. FX Cross-Matrix with TARGET2 backward holiday/weekend resolution
 *   2. 90-Day Sparkline Terminal with SVG chart & 33-currency watchlist
 *   3. Audit-Grade Currency Converter with BigInt rational math & EUR triangulation
 *   4. Sovereign Macro Table & CPI Inflation Purchasing Power Calculator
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
      name: 'All Currencies (167)',
      codes: [] // filled dynamically
    }
  };

  const STATUTORY_ANCHOR_PEGS = {
    XPF: { anchor: 'EUR', mult: 119.33174 },
    FKP: { anchor: 'GBP', mult: 1 },
    GIP: { anchor: 'GBP', mult: 1 },
    SHP: { anchor: 'GBP', mult: 1 },
    GGP: { anchor: 'GBP', mult: 1 },
    JEP: { anchor: 'GBP', mult: 1 },
    IMP: { anchor: 'GBP', mult: 1 },
    FOK: { anchor: 'DKK', mult: 1 },
    KID: { anchor: 'AUD', mult: 1 },
    TVD: { anchor: 'AUD', mult: 1 },
    BTN: { anchor: 'INR', mult: 1 },
    MOP: { anchor: 'HKD', mult: 1.03 },
    AWG: { anchor: 'USD', mult: 1.79 },
    CNH: { anchor: 'CNY', mult: 1 }
  };

  function resolveFromMapWithPegs(map, code, baseCurrency = 'EUR') {
    if (code === baseCurrency) return 1;
    if (map && map[code] != null) return map[code];
    if (code === 'XCG' && map?.ANG != null) return map.ANG;
    if (code === 'ANG' && map?.XCG != null) return map.XCG;
    const peg = STATUTORY_ANCHOR_PEGS[code];
    if (peg) {
      const anchorVal = peg.anchor === baseCurrency ? 1 : map?.[peg.anchor];
      if (anchorVal != null) return Number((anchorVal * peg.mult).toPrecision(8));
    }
    return null;
  }

  // Convert ISO-2 country code to emoji flag
  function iso2ToFlag(iso2) {
    if (!iso2 || typeof iso2 !== 'string' || iso2.length !== 2) return '🌐';
    const upper = iso2.toUpperCase();
    return String.fromCodePoint(...[...upper].map(c => 127397 + c.charCodeAt(0)));
  }

  // --- Exact BigInt Rational Arithmetic ---
  // Every finite JavaScript number fits; larger text input would make BigInt arithmetic block the process.
  const MAX_NUMERIC_LENGTH = 400;
  const MAX_NUMERIC_EXPONENT = 400;

  function parseDecimalToScaledBigInt(value) {
    const str = typeof value === 'number' ? value.toString() : String(value).trim();
    if (str.length > MAX_NUMERIC_LENGTH) {
      throw new RangeError(`Numeric value is too long (max ${MAX_NUMERIC_LENGTH} characters)`);
    }
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(str)) {
      throw new TypeError(`Invalid numeric value: ${value}`);
    }
    const negative = str.startsWith('-');
    const unsigned = str.replace(/^[+-]/, '');
    const [mantissa, expPart] = unsigned.split(/[eE]/);
    const exp = expPart ? parseInt(expPart, 10) : 0;
    if (Math.abs(exp) > MAX_NUMERIC_EXPONENT) {
      throw new RangeError(`Exponent out of range (max ${MAX_NUMERIC_EXPONENT})`);
    }
    const dotIdx = mantissa.indexOf('.');
    let digits = dotIdx >= 0 ? mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1) : mantissa;
    const fracLen = dotIdx >= 0 ? mantissa.length - dotIdx - 1 : 0;
    let scale = fracLen - exp;
    if (scale < 0) {
      digits += '0'.repeat(-scale);
      scale = 0;
    }
    digits = digits.replace(/^0+(?=\d)/, '') || '0';
    let intVal = BigInt(digits);
    if (negative && intVal !== 0n) intVal = -intVal;
    return { intVal, scale };
  }

  function divideAndRoundRational(numerator, denominator, decimals = 4, roundingMode = 'half-even') {
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) {
      throw new RangeError(`decimals must be between 0 and 12 (got ${decimals})`);
    }
    if (denominator === 0n) throw new RangeError('Division by zero');

    let num = numerator;
    let den = denominator;
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const negative = num < 0n;
    const absNum = negative ? -num : num;
    const scaleFactor = 10n ** BigInt(decimals);
    const scaledNum = absNum * scaleFactor;
    let quotient = scaledNum / den;
    const remainder = scaledNum % den;

    if (remainder !== 0n) {
      const twiceRem = remainder * 2n;
      if (roundingMode === 'half-up') {
        if (twiceRem >= den) quotient += 1n;
      } else if (roundingMode === 'half-even') {
        if (twiceRem > den || (twiceRem === den && (quotient & 1n) === 1n)) {
          quotient += 1n;
        }
      } else if (roundingMode === 'ceil') {
        if (!negative) quotient += 1n;
      } else if (roundingMode === 'floor') {
        if (negative) quotient += 1n;
      }
    }

    const signedQuotient = negative && quotient !== 0n ? -quotient : quotient;
    if (decimals === 0) return Number(signedQuotient);

    const signStr = signedQuotient < 0n ? '-' : '';
    const absStr = (signedQuotient < 0n ? -signedQuotient : signedQuotient)
      .toString()
      .padStart(decimals + 1, '0');
    const intPart = absStr.slice(0, absStr.length - decimals);
    const fracPart = absStr.slice(absStr.length - decimals);
    return Number(`${signStr}${intPart}.${fracPart}`);
  }

  function roundDecimal(value, decimals = 4, roundingMode = 'half-even') {
    const { intVal, scale } = parseDecimalToScaledBigInt(value);
    return divideAndRoundRational(intVal, 10n ** BigInt(scale), decimals, roundingMode);
  }

  // --- Calendar Date Utilities ---
  function stepBackDate(isoDate, days) {
    const d = new Date(`${isoDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - days);
    return d.toISOString().slice(0, 10);
  }

  function diffDays(laterIso, earlierIso) {
    const a = Date.parse(`${laterIso}T00:00:00Z`);
    const b = Date.parse(`${earlierIso}T00:00:00Z`);
    return Math.round((a - b) / 86400000);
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
    macroMap: new Map(),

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
    macroRegion: 'all',
    macroSort: { col: 'gdpUsd', asc: false },
    cpiAmount: 1000,
    cpiCountry: 'US',
    cpiFromYear: 2015,
    cpiToYear: 2024
  };

  // --- FX Engine Class ---
  class FxEngine {
    constructor(dataset) {
      this.dataset = dataset;
      this.baseCurrency = (dataset.baseCurrency || 'EUR').toUpperCase();
      this.sortedDates = Object.keys(dataset.rates || {}).sort();
      this.earliestDate = this.sortedDates[0];
      this.latestDate = this.sortedDates[this.sortedDates.length - 1];

      this.spotRates = dataset.spotRates || {};
      this.spotDate = dataset.spotDate || this.latestDate;
      this.treasuryQuarterly = dataset.treasuryQuarterlyRates || {};
      this.sortedQuarters = Object.keys(this.treasuryQuarterly).sort();
      this.latestQuarter = this.sortedQuarters[this.sortedQuarters.length - 1] || '';

      this.currencyMap = new Map();
      for (const c of dataset.currencies || []) {
        this.currencyMap.set(c.code.toUpperCase(), c);
      }

      this.macroByIso2 = new Map();
      for (const m of dataset.macro || []) {
        this.macroByIso2.set(m.iso2.toUpperCase(), m);
      }
    }

    isEcbCurrency(code) {
      if (code === this.baseCurrency) return true;
      return Boolean(this.currencyMap.get(code)?.ecbReference);
    }

    resolveMergedMapForDate(isoDate) {
      const dayRates = this.dataset.rates[isoDate] || {};
      if (this.latestQuarter && isoDate <= this.latestQuarter) {
        let qPick = this.sortedQuarters[0];
        for (let i = this.sortedQuarters.length - 1; i >= 0; i--) {
          if (this.sortedQuarters[i] <= isoDate) {
            qPick = this.sortedQuarters[i];
            break;
          }
        }
        return { ...(this.treasuryQuarterly[qPick] || {}), ...dayRates };
      }
      const latestQ = this.latestQuarter ? (this.treasuryQuarterly[this.latestQuarter] || {}) : {};
      return { ...latestQ, ...this.spotRates, ...dayRates };
    }

    resolveEffectiveDate(requestedDateInput, maxFallbackDays = 14) {
      const requestedDate = requestedDateInput ? String(requestedDateInput).trim() : this.latestDate;
      const targetDate = requestedDate > this.latestDate ? this.latestDate : requestedDate;

      for (let offset = 0; offset <= maxFallbackDays; offset++) {
        const candidate = stepBackDate(targetDate, offset);
        if (this.dataset.rates[candidate]) {
          const fallbackDays = diffDays(requestedDate, candidate);
          let reason = 'Business Day';
          if (fallbackDays > 0) {
            const reqDow = getDayOfWeekName(requestedDate);
            if (reqDow === 'Sun' || reqDow === 'Sat') {
              reason = `Weekend (${reqDow})`;
            } else if (requestedDate.endsWith('-01-01')) {
              reason = "New Year's Day (TARGET2 Holiday)";
            } else {
              reason = 'TARGET2 Bank Holiday';
            }
          }
          return {
            requestedDate,
            effectiveRateDate: candidate,
            fallbackDays,
            reason
          };
        }
        if (candidate < this.earliestDate) break;
      }

      return {
        requestedDate,
        effectiveRateDate: this.latestDate,
        fallbackDays: diffDays(requestedDate, this.latestDate),
        reason: 'Dataset Boundary Fallback'
      };
    }

    getEurRateRational(dayRates, code) {
      if (code === this.baseCurrency) {
        return { intVal: 1n, scale: 0 };
      }
      const raw = resolveFromMapWithPegs(dayRates, code, this.baseCurrency);
      if (raw === undefined || raw === null) {
        throw new RangeError(`Missing ${this.baseCurrency}->${code} rate`);
      }
      return parseDecimalToScaledBigInt(raw);
    }

    resolveRate(from, to, options = {}) {
      const fromCode = from.toUpperCase();
      const toCode = to.toUpperCase();
      const maxFallbackDays = options.maxFallbackDays ?? 14;
      const rateDecimals = options.rateDecimals ?? 6;
      const roundingMode = options.roundingMode ?? 'half-even';

      const dateResolution = this.resolveEffectiveDate(options.date, maxFallbackDays);
      const dayRates = this.resolveMergedMapForDate(options.date ? dateResolution.effectiveRateDate : this.spotDate);

      let rate = 1;
      let inverseRate = 1;
      let numStr = '1';
      let denStr = '1';

      if (fromCode !== toCode) {
        const fromR = this.getEurRateRational(dayRates, fromCode);
        const toR = this.getEurRateRational(dayRates, toCode);
        const num = toR.intVal * (10n ** BigInt(fromR.scale));
        const den = fromR.intVal * (10n ** BigInt(toR.scale));
        rate = divideAndRoundRational(num, den, rateDecimals, roundingMode);
        inverseRate = divideAndRoundRational(den, num, rateDecimals, roundingMode);
        const toRaw = resolveFromMapWithPegs(dayRates, toCode, this.baseCurrency);
        const fromRaw = resolveFromMapWithPegs(dayRates, fromCode, this.baseCurrency);
        numStr = (toCode === 'EUR' ? 1 : toRaw).toString();
        denStr = (fromCode === 'EUR' ? 1 : fromRaw).toString();
      }

      return {
        from: fromCode,
        to: toCode,
        rate,
        inverseRate,
        requestedDate: dateResolution.requestedDate,
        effectiveRateDate: dateResolution.effectiveRateDate,
        fallbackDays: dateResolution.fallbackDays,
        reason: dateResolution.reason,
        numStr,
        denStr,
        triangulatedVia: (fromCode !== this.baseCurrency && toCode !== this.baseCurrency) ? this.baseCurrency : null
      };
    }

    convert(amount, from, to, options = {}) {
      const decimals = options.decimals ?? 4;
      const roundingMode = options.roundingMode ?? 'half-even';
      const resolved = this.resolveRate(from, to, options);

      let converted;
      if (from === to) {
        converted = roundDecimal(amount, decimals, roundingMode);
      } else {
        const dayRates = this.resolveMergedMapForDate(options.date ? resolved.effectiveRateDate : this.spotDate);
        const amtR = parseDecimalToScaledBigInt(amount);
        const fromR = this.getEurRateRational(dayRates, from.toUpperCase());
        const toR = this.getEurRateRational(dayRates, to.toUpperCase());
        const num = amtR.intVal * toR.intVal * (10n ** BigInt(fromR.scale));
        const den = fromR.intVal * (10n ** BigInt(amtR.scale + toR.scale));
        converted = divideAndRoundRational(num, den, decimals, roundingMode);
      }
      if (!Number.isFinite(converted)) {
        throw new RangeError('Converted amount is out of range');
      }

      return {
        amount,
        from,
        to,
        converted,
        rate: resolved.rate,
        inverseRate: resolved.inverseRate,
        requestedDate: resolved.requestedDate,
        effectiveRateDate: resolved.effectiveRateDate,
        fallbackDays: resolved.fallbackDays,
        reason: resolved.reason,
        triangulatedVia: resolved.triangulatedVia,
        decimals,
        roundingMode,
        numStr: resolved.numStr,
        denStr: resolved.denStr
      };
    }

    rateSeries(from, to) {
      const fUp = from.toUpperCase();
      const tUp = to.toUpperCase();
      const bothEcb = this.isEcbCurrency(fUp) && this.isEcbCurrency(tUp);
      const points = [];

      if (bothEcb) {
        for (const date of this.sortedDates) {
          const res = this.resolveRate(fUp, tUp, { date, maxFallbackDays: 0 });
          points.push({ date, rate: res.rate });
        }
      } else {
        for (const qDate of this.sortedQuarters) {
          const qMap = { ...(this.dataset.rates[qDate] || {}), ...(this.treasuryQuarterly[qDate] || {}) };
          const fVal = resolveFromMapWithPegs(qMap, fUp, this.baseCurrency);
          const tVal = resolveFromMapWithPegs(qMap, tUp, this.baseCurrency);
          if (fVal == null || tVal == null) continue;
          const fromR = parseDecimalToScaledBigInt(fVal);
          const toR = parseDecimalToScaledBigInt(tVal);
          const r = fUp === tUp ? 1 : divideAndRoundRational(
            toR.intVal * (10n ** BigInt(fromR.scale)),
            fromR.intVal * (10n ** BigInt(toR.scale)),
            6,
            'half-even'
          );
          points.push({ date: qDate, rate: r });
        }
        const spotPtDate = this.spotDate > this.latestDate ? this.spotDate : this.latestDate;
        if (!points.length || spotPtDate > points[points.length - 1].date) {
          const spotRes = this.resolveRate(fUp, tUp, {});
          points.push({ date: spotPtDate, rate: spotRes.rate });
        }
      }

      if (points.length === 0) return null;

      let min = points[0].rate;
      let max = points[0].rate;
      let minDate = points[0].date;
      let maxDate = points[0].date;
      let sum = 0;

      for (const p of points) {
        if (p.rate < min) { min = p.rate; minDate = p.date; }
        if (p.rate > max) { max = p.rate; maxDate = p.date; }
        sum += p.rate;
      }

      const first = points[0].rate;
      const last = points[points.length - 1].rate;
      const mean = roundDecimal(sum / points.length, 6, 'half-even');
      const changePct = roundDecimal(((last - first) / first) * 100, 4, 'half-even');

      return {
        from,
        to,
        startDate: points[0].date,
        endDate: points[points.length - 1].date,
        count: points.length,
        min,
        max,
        minDate,
        maxDate,
        mean,
        first,
        last,
        changePct,
        points
      };
    }

    inflationAdjust(amount, iso2, fromYear, toYear, decimals = 2) {
      const snap = this.macroByIso2.get(iso2.toUpperCase());
      if (!snap) throw new Error(`Unknown country ${iso2}`);
      const cpi = snap.cpiInflationAnnual || {};

      let multiplier = 1;
      const annualRates = {};
      const fromY = Number(fromYear);
      const toY = Number(toYear);

      if (fromY < toY) {
        for (let y = fromY + 1; y <= toY; y++) {
          const r = cpi[String(y)] ?? 0;
          annualRates[String(y)] = r;
          multiplier *= (1 + r / 100);
        }
      } else if (fromY > toY) {
        for (let y = toY + 1; y <= fromY; y++) {
          const r = cpi[String(y)] ?? 0;
          annualRates[String(y)] = r;
          multiplier /= (1 + r / 100);
        }
      }

      const adjustedAmount = roundDecimal(amount * multiplier, decimals, 'half-even');
      const cumulativeInflationPct = roundDecimal((multiplier - 1) * 100, 2, 'half-even');
      const diffYears = Math.abs(toY - fromY);
      const cagrPct = diffYears > 0
        ? roundDecimal((Math.pow(multiplier, 1 / diffYears) - 1) * 100, 2, 'half-even')
        : 0;

      return {
        amount,
        country: snap.iso2,
        countryName: snap.name,
        currency: snap.currency,
        fromYear: fromY,
        toYear: toY,
        adjustedAmount,
        cumulativeInflationPct,
        cagrPct,
        multiplier: roundDecimal(multiplier, 6, 'half-even'),
        annualRates,
        allRates: snap.cpiInflationAnnual
      };
    }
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

  // 1. Matrix View
  function renderCrossMatrix() {
    const matrixDateInput = document.getElementById('matrix-date');
    const requestedDate = matrixDateInput ? matrixDateInput.value : state.latestDate;
    const resolution = engine.resolveEffectiveDate(requestedDate);

    // Update resolution badge
    const badgeEl = document.getElementById('matrix-res-badge');
    if (badgeEl) {
      if (resolution.fallbackDays === 0) {
        badgeEl.className = 'resolution-banner direct';
        badgeEl.innerHTML = `<strong>TARGET2 Business Day:</strong> Rates effective for ${resolution.effectiveRateDate} (0 fallback days)`;
      } else {
        badgeEl.className = 'resolution-banner';
        badgeEl.innerHTML = `<strong>Backward Resolution:</strong> ${resolution.requestedDate} &rarr; <strong>${resolution.effectiveRateDate}</strong> (${resolution.fallbackDays}d fallback: ${resolution.reason})`;
      }
    }

    const groupKey = state.matrixGroup;
    let currencyCodes = CURRENCY_GROUPS[groupKey].codes;
    if (groupKey === 'all' || !currencyCodes.length) {
      currencyCodes = state.currencies.map(c => c.code);
    }

    const tableWrap = document.getElementById('matrix-table-wrap');
    if (!tableWrap) return;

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
          const res = engine.resolveRate(fromCode, toCode, { date: resolution.effectiveRateDate, rateDecimals: 4 });
          const isSelected = state.selectedPair.from === fromCode && state.selectedPair.to === toCode;
          html += `<td class="matrix-cell cell-num ${isSelected ? 'cell-active' : ''}" data-from="${fromCode}" data-to="${toCode}" data-rate="${res.rate}">${res.rate.toFixed(4)}</td>`;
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
    const requestedDate = matrixDateInput ? matrixDateInput.value : state.latestDate;
    const res = engine.resolveRate(from, to, { date: requestedDate, rateDecimals: 6 });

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
            <span>TARGET2: <strong>${res.fallbackDays === 0 ? 'Direct Trading Day' : `${res.fallbackDays}d fallback`}</strong></span>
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

  // 2. 90-Day Sparkline View
  function renderSparklineTerminal() {
    const from = state.sparklineFrom;
    const to = state.sparklineTo;

    // Update selectors
    const fromSel = document.getElementById('sparkline-from');
    const toSel = document.getElementById('sparkline-to');
    if (fromSel && fromSel.value !== from) fromSel.value = from;
    if (toSel && toSel.value !== to) toSel.value = to;

    const series = engine.rateSeries(from, to);
    if (!series) return;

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
          ${isPos ? '+' : ''}${diffFromStart.toFixed(2)}% vs day 1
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
        const series = engine.rateSeries(base, c.code);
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
      });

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
    const decimals = parseInt(decimalsSel?.value, 10) || 4;
    const roundingMode = roundingSel?.value || 'half-even';

    state.convertAmount = amount;
    state.convertFrom = from;
    state.convertTo = to;
    state.convertDate = date;
    state.convertDecimals = decimals;
    state.convertRounding = roundingMode;

    const res = engine.convert(amount, from, to, {
      date,
      decimals,
      roundingMode
    });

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

      let step1Desc = `Date input <code>${res.requestedDate}</code> checked against TARGET2 ECB calendar.`;
      if (res.fallbackDays > 0) {
        step1Desc += ` Non-trading day detected (${res.reason}). Successfully stepped backward ${res.fallbackDays} day(s) to effective trading day <code>${res.effectiveRateDate}</code>.`;
      } else {
        step1Desc += ` Verified official active business trading day <code>${res.effectiveRateDate}</code>.`;
      }

      let step2Math = '';
      if (isSame) {
        step2Math = `From and To currencies are identical (${from} == ${to}). Rate is unity (1.000000).`;
      } else if (from === 'EUR') {
        step2Math = `Direct Base Quote: 1 EUR = ${res.rate} ${to} (from ECB daily fixing)`;
      } else if (to === 'EUR') {
        step2Math = `Inverse Base Quote: 1 ${from} = 1 / ${res.inverseRate} EUR`;
      } else {
        step2Math = `Cross Rate Formula = Rate(EUR &rarr; ${to}) / Rate(EUR &rarr; ${from})<br>` +
                    `= ${res.numStr} / ${res.denStr} = <strong>${res.rate.toFixed(decimals)}</strong>`;
      }

      let step3Math = `Using arbitrary-precision integer scaling: (Amount &times; Numerator) / Denominator.<br>` +
                      `Rounding applied: <code>${roundingMode}</code> to <strong>${decimals} decimal places</strong>.<br>` +
                      `Banker's unbiased tie-breaking ensures strict financial audit compliance.`;

      auditCard.innerHTML = `
        <div class="panel-title" style="margin-bottom:12px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
          Audit-Grade Derivation Trail
        </div>

        <div class="audit-step">
          <div class="step-num">1</div>
          <div class="step-content">
            <div class="step-title">TARGET2 Calendar Backward Resolution</div>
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
              Source: European Central Bank (ECB Euro Foreign Exchange Reference Rates). Free reuse with attribution under ECB Copyright.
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

    const totalGdp = list.reduce((sum, c) => sum + (c.gdpUsd || 0), 0);
    const avgCpi = list.reduce((sum, c) => sum + (c.cpiInflationAnnual?.['2024'] || 0), 0) / list.length;

    const sortedByCpi = [...list].sort((a, b) => (b.cpiInflationAnnual?.['2024'] || 0) - (a.cpiInflationAnnual?.['2024'] || 0));
    const highestCpi = sortedByCpi[0];
    const lowestCpi = sortedByCpi[sortedByCpi.length - 1];

    const kpiWrap = document.getElementById('macro-kpis-wrap');
    if (kpiWrap) {
      kpiWrap.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Sovereign Nations</div>
          <div class="kpi-value">${list.length} Countries</div>
          <div class="kpi-sub">World Bank Indicators v2</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Combined Tracked GDP</div>
          <div class="kpi-value num">$${(totalGdp / 1e12).toFixed(2)} Trillion</div>
          <div class="kpi-sub">Global Economic Scope</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Average 2024 Inflation</div>
          <div class="kpi-value num ${avgCpi > 4 ? 'badge-amber' : 'badge-emerald'}">${avgCpi.toFixed(2)}%</div>
          <div class="kpi-sub">Annual CPI Rate</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Highest 2024 Inflation</div>
          <div class="kpi-value num badge-rose" style="font-size:18px;">
            ${highestCpi.name} (+${highestCpi.cpiInflationAnnual['2024'].toFixed(1)}%)
          </div>
          <div class="kpi-sub">Lowest: ${lowestCpi.name} (${lowestCpi.cpiInflationAnnual['2024'].toFixed(1)}%)</div>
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
    const fromYear = parseInt(fromYearSel?.value, 10) || 2015;
    const toYear = parseInt(toYearSel?.value, 10) || 2024;

    state.cpiAmount = amount;
    state.cpiCountry = countryIso2;
    state.cpiFromYear = fromYear;
    state.cpiToYear = toYear;

    const res = engine.inflationAdjust(amount, countryIso2, fromYear, toYear);

    const displayEl = document.getElementById('cpi-result-display');
    if (displayEl) {
      const isPos = res.cumulativeInflationPct >= 0;
      displayEl.innerHTML = `
        <div style="font-size:12px; color:var(--text-muted); font-family:var(--font-mono);">
          Purchasing Power Equivalence in ${res.countryName} (${res.country}):
        </div>
        <div style="font-size:24px; font-weight:800; color:var(--color-cyan); font-family:var(--font-mono);">
          ${amount.toLocaleString()} ${res.currency} (${res.fromYear}) &equals; ${res.adjustedAmount.toLocaleString()} ${res.currency} (${res.toYear})
        </div>
        <div style="display:flex; gap:12px; flex-wrap:wrap; font-size:12px; font-family:var(--font-mono); margin-top:4px;">
          <span>Cumulative Inflation: <strong class="${isPos ? 'badge-amber' : 'badge-emerald'}">${isPos ? '+' : ''}${res.cumulativeInflationPct.toFixed(2)}%</strong></span>
          <span>Annual CAGR: <strong>${res.cagrPct.toFixed(2)}% / yr</strong></span>
          <span>Multiplier: <strong>&times;${res.multiplier}</strong></span>
        </div>
      `;
    }

    // Chart
    const chartWrap = document.getElementById('cpi-chart-wrap');
    if (chartWrap) {
      chartWrap.innerHTML = createCpiBarChartSvg(res.allRates, res.countryName);
    }
  }

  function renderMacroTable() {
    const tbody = document.getElementById('macro-tbody');
    if (!tbody) return;

    const search = state.macroSearch.toLowerCase().trim();
    const region = state.macroRegion;

    let items = state.macroList.filter(item => {
      if (region !== 'all' && item.region !== region) return false;
      if (search) {
        const match = item.name.toLowerCase().includes(search) ||
                      item.iso2.toLowerCase().includes(search) ||
                      item.iso3.toLowerCase().includes(search) ||
                      item.currency.toLowerCase().includes(search);
        if (!match) return false;
      }
      return true;
    });

    // Sort
    const { col, asc } = state.macroSort;
    items.sort((a, b) => {
      let va = col === 'cpi' ? a.cpiInflationAnnual?.['2024'] : a[col];
      let vb = col === 'cpi' ? b.cpiInflationAnnual?.['2024'] : b[col];
      if (typeof va === 'string') return asc ? va.localeCompare(vb) : vb.localeCompare(va);
      return asc ? (va || 0) - (vb || 0) : (vb || 0) - (va || 0);
    });

    tbody.innerHTML = items.map(m => {
      const flag = iso2ToFlag(m.iso2);
      const cpi2024 = m.cpiInflationAnnual?.['2024'];
      const cpiColor = cpi2024 > 4 ? 'badge-rose' : cpi2024 > 2 ? 'badge-amber' : 'badge-emerald';

      const gdpFormatted = m.gdpUsd >= 1e12
        ? `$${(m.gdpUsd / 1e12).toFixed(2)} T`
        : `$${(m.gdpUsd / 1e9).toFixed(1)} B`;

      const popFormatted = m.population >= 1e6
        ? `${(m.population / 1e6).toFixed(1)} M`
        : m.population.toLocaleString();

      return `
        <tr class="macro-row" data-iso2="${m.iso2}">
          <td>
            <div class="currency-cell">
              <span class="currency-flag">${flag}</span>
              <div>
                <div class="currency-code">${m.name}</div>
                <div class="currency-name">${m.iso2} &middot; ${m.iso3}</div>
              </div>
            </div>
          </td>
          <td style="color:var(--text-secondary); font-size:11px;">${m.region}</td>
          <td><span class="badge badge-muted">${m.currency}</span></td>
          <td class="cell-num num align-right"><strong>${gdpFormatted}</strong></td>
          <td class="cell-num num align-right">$${m.gdpPerCapitaUsd.toLocaleString()}</td>
          <td class="cell-num num align-right">${popFormatted}</td>
          <td class="cell-num num align-right">
            <span class="badge ${cpiColor}">
              ${cpi2024 !== undefined ? `${cpi2024 > 0 ? '+' : ''}${cpi2024.toFixed(1)}%` : 'N/A'}
            </span>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr.macro-row').forEach(row => {
      row.addEventListener('click', () => {
        const iso2 = row.getAttribute('data-iso2');
        const cpiSel = document.getElementById('cpi-country');
        if (cpiSel) {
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
  async function loadSeedData() {
    const candidateUrls = [
      './data/seed.json',
      '../data/seed.json',
      '/data/seed.json'
    ];

    let loadedData = null;
    let fetchError = null;

    for (const url of candidateUrls) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          loadedData = await res.json();
          break;
        }
      } catch (err) {
        fetchError = err;
      }
    }

    if (!loadedData) {
      console.warn('Could not auto-fetch seed.json. Showing fallback UI.', fetchError);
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

    state.sortedDates = Object.keys(dataset.rates || {}).sort();
    state.earliestDate = state.sortedDates[0];
    state.latestDate = state.sortedDates[state.sortedDates.length - 1];

    state.macroList = dataset.macro || [];
    state.macroMap = new Map();
    for (const m of state.macroList) {
      state.macroMap.set(m.iso2.toUpperCase(), m);
    }

    engine = new FxEngine(dataset);

    // Update Header Status Info
    const statusPill = document.getElementById('header-status-pill');
    if (statusPill) {
      statusPill.innerHTML = `
        <span class="live-pulse"></span>
        <span>ECB TARGET2 &middot; ${state.currencies.length} Currencies &middot; ${state.sortedDates.length} Dates (${state.earliestDate} &rarr; ${state.latestDate})</span>
      `;
    }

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
      cpiCountry.innerHTML = state.macroList.map(m => {
        const flag = iso2ToFlag(m.iso2);
        return `<option value="${m.iso2}">${flag} ${m.name} (${m.currency})</option>`;
      }).join('');
      cpiCountry.value = 'US';
    }

    // 5. Macro Region Selector
    const macroRegionSel = document.getElementById('macro-region-filter');
    if (macroRegionSel) {
      const regions = [...new Set(state.macroList.map(m => m.region))].sort();
      macroRegionSel.innerHTML = '<option value="all">All Regions</option>' +
        regions.map(r => `<option value="${r}">${r}</option>`).join('');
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
      // 2026-03-29 is Sunday, falls back to 2026-03-27 Friday
      if (matrixDateInput) matrixDateInput.value = '2026-03-29';
      renderCrossMatrix();
    });
    document.getElementById('btn-preset-newyear')?.addEventListener('click', () => {
      // 2026-01-01 is New Year's Day, falls back to 2025-12-31
      if (matrixDateInput) matrixDateInput.value = '2026-01-01';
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
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const parsed = JSON.parse(evt.target.result);
          initApplication(parsed);
        } catch (err) {
          alert('Failed to parse JSON file: ' + err.message);
        }
      };
      reader.readAsText(file);
    }
  }

  // Bootstrap when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadSeedData);
  } else {
    loadSeedData();
  }
})();
