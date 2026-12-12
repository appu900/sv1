/**
 * Exact maths for scaling amounts written as a range ("2–3 tablespoons").
 * Plain functions so they can be tested.
 *
 * The AI scaler turned 2–3 tablespoons, doubled, into 4–5 (client deck,
 * 8 Dec 2026). A range scales at both ends by the same ratio: 4–6.
 */

const FRACTIONS: Record<string, number> = {
  '½': 0.5, '¼': 0.25, '¾': 0.75,
  '⅓': 1 / 3, '⅔': 2 / 3,
  '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875,
};
const FRACTION_CHARS = Object.keys(FRACTIONS).join('');

/** "2", "2.5", "1½", "½", "1/2", "1 1/2" → number; null when it is not an amount. */
export function parseAmount(text: string): number | null {
  const t = text.trim();
  let m = new RegExp(`^(\\d+(?:\\.\\d+)?)?\\s*([${FRACTION_CHARS}])$`).exec(t);
  if (m) return (m[1] ? parseFloat(m[1]) : 0) + FRACTIONS[m[2]];
  m = /^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (m) {
    const denominator = parseFloat(m[3]);
    if (!denominator) return null;
    return (m[1] ? parseFloat(m[1]) : 0) + parseFloat(m[2]) / denominator;
  }
  m = /^\d+(?:\.\d+)?$/.exec(t);
  return m ? parseFloat(t) : null;
}

/** A cook-friendly number: whole when close, else ¼ ⅓ ½ ⅔ ¾, else one decimal. */
export function smartRound(n: number): string {
  if (n <= 0) return '0';
  if (Math.abs(n - Math.round(n)) < 0.05) return Math.round(n).toString();

  const fractions: [number, string][] = [
    [0.25, '¼'], [0.33, '⅓'], [0.5, '½'], [0.67, '⅔'], [0.75, '¾'],
  ];
  const whole = Math.floor(n);
  const frac = n - whole;
  for (const [value, symbol] of fractions) {
    if (Math.abs(frac - value) < 0.08) return whole > 0 ? `${whole}${symbol}` : symbol;
  }
  const rounded = Math.round(n * 10) / 10;
  return rounded % 1 === 0 ? rounded.toString() : rounded.toFixed(1);
}

const AMOUNT = `(?:\\d+\\s+\\d+\\s*\\/\\s*\\d+|\\d+\\s*\\/\\s*\\d+|\\d+(?:\\.\\d+)?\\s*[${FRACTION_CHARS}]|[${FRACTION_CHARS}]|\\d+(?:\\.\\d+)?)`;
const RANGE = new RegExp(`^(${AMOUNT})(\\s*(?:-|–|—)\\s*|\\s+to\\s+)(${AMOUNT})(?=$|[\\s,a-zA-Z(])(.*)$`, 'i');

/** Times, temperatures and sizes describe the method, not how much food: never scaled. */
const NOT_AN_AMOUNT = /^\s*(mins?|minutes?|hours?|hrs?|secs?|seconds?|days?|weeks?|°|degrees?|cm|mm|inch(es)?)\b/i;

/**
 * "2–3 tablespoons" × 2 → "4–6 tablespoons". Null when the text does not
 * start with a range of amounts (the caller keeps its own answer).
 */
export function scaleRange(quantity: string, ratio: number): string | null {
  const match = RANGE.exec((quantity ?? '').trim());
  if (!match || !Number.isFinite(ratio) || ratio <= 0) return null;
  const [, lowText, separator, highText, rest] = match;
  if (NOT_AN_AMOUNT.test(rest)) return null;
  const low = parseAmount(lowText);
  const high = parseAmount(highText);
  if (low === null || high === null || high < low) return null;
  const scaledLow = smartRound(low * ratio);
  const scaledHigh = smartRound(high * ratio);
  const amount = scaledLow === scaledHigh ? scaledLow : `${scaledLow}${separator}${scaledHigh}`;
  return `${amount}${rest}`;
}
