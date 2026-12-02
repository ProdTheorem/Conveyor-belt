const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi'];

/** Below 1,000: whole numbers. Then 3 significant digits with K..Qi. From 1e21: 1.23e21. Rounds down. */
export function formatNumber(x: number): string {
  if (!isFinite(x)) return String(x);
  if (x < 0) return '-' + formatNumber(-x);
  if (x < 1000) return String(Math.floor(x));
  let exp = Math.floor(Math.log10(x));
  // Guard against log10 rounding (e.g. 999.9999 → 3).
  if (Math.pow(10, exp) > x) exp--;
  if (exp >= 21) {
    const m = Math.floor((x / Math.pow(10, exp)) * 100 + 1e-9) / 100;
    return `${m.toFixed(2)}e${exp}`;
  }
  const group = Math.floor(exp / 3);
  const mant = x / Math.pow(1000, group);
  const decimals = 2 - (exp - group * 3);
  const f = Math.pow(10, decimals);
  const shown = Math.floor(mant * f + 1e-9) / f;
  return shown.toFixed(decimals) + SUFFIXES[group];
}

/** Whole number with thousands separators: 1000000 → "1,000,000". */
export function withCommas(x: number): string {
  return Math.floor(x).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The goal counter (M7): "Diamonds 1,234 / 1,000,000". */
export function goalText(diamondsSold: number, goal: number): string {
  return `Diamonds ${withCommas(diamondsSold)} / ${withCommas(goal)}`;
}
