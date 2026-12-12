import { parseAmount, scaleRange, smartRound } from './serving-scale-math';

describe('parseAmount', () => {
  it('reads whole numbers, decimals and fractions', () => {
    expect(parseAmount('2')).toBe(2);
    expect(parseAmount('2.5')).toBe(2.5);
    expect(parseAmount('½')).toBe(0.5);
    expect(parseAmount('1½')).toBe(1.5);
    expect(parseAmount('1 ½')).toBe(1.5);
    expect(parseAmount('1/2')).toBe(0.5);
    expect(parseAmount('1 1/2')).toBe(1.5);
  });

  it('rejects anything else', () => {
    expect(parseAmount('a splash')).toBeNull();
    expect(parseAmount('1/0')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });
});

describe('scaleRange', () => {
  it('scales both ends of a range (deck: 2–3 tablespoons doubled is 4–6, not 4–5)', () => {
    expect(scaleRange('2–3 tablespoons', 2)).toBe('4–6 tablespoons');
    expect(scaleRange('2–3 tablespoons sauce mix', 2)).toBe('4–6 tablespoons sauce mix');
    expect(scaleRange('2-3 tablespoons', 2)).toBe('4-6 tablespoons');
    expect(scaleRange('2 to 3 cups', 1.5)).toBe('3 to 4½ cups');
  });

  it('handles fractions and scaling down', () => {
    expect(scaleRange('½–1 cup', 2)).toBe('1–2 cup');
    expect(scaleRange('1½-2 tsp', 2)).toBe('3-4 tsp');
    expect(scaleRange('4–6 cloves', 0.5)).toBe('2–3 cloves');
    expect(scaleRange('1/2 - 1 cup stock', 3)).toBe('1½ - 3 cup stock');
  });

  it('writes one number when both ends round the same', () => {
    expect(scaleRange('1–1.02 kg', 1)).toBe('1 kg');
  });

  it('leaves times, temperatures and sizes alone', () => {
    expect(scaleRange('2–3 minutes on high heat', 2)).toBeNull();
    expect(scaleRange('180-200°C', 2)).toBeNull();
    expect(scaleRange('2-3 cm piece ginger', 2)).toBeNull();
  });

  it('returns null when the text does not start with a range', () => {
    expect(scaleRange('2 tablespoons', 2)).toBeNull();
    expect(scaleRange('to taste', 2)).toBeNull();
    expect(scaleRange('a splash', 2)).toBeNull();
    expect(scaleRange('3–2 cups', 2)).toBeNull();
    expect(scaleRange('', 2)).toBeNull();
    expect(scaleRange('2–3 cups', 0)).toBeNull();
  });
});

describe('smartRound', () => {
  it('prefers whole numbers and common fractions', () => {
    expect(smartRound(4)).toBe('4');
    expect(smartRound(4.02)).toBe('4');
    expect(smartRound(1.5)).toBe('1½');
    expect(smartRound(0.33)).toBe('⅓');
    expect(smartRound(2.6)).toBe('2⅔');
    expect(smartRound(2.4)).toBe('2⅓');
    expect(smartRound(2.42)).toBe('2.4');
  });
});
