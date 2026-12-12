/**
 * Ranking help for the nutrition food search. Plain functions so they can
 * be tested.
 *
 * Client deck, 8 Dec 2026: searching "banana" led with "Bananas, dehydrated,
 * or banana powder", and listed what looked like the same food twice.
 */

/** Words that say a food is the plain, fresh form. */
const PLAIN = new Set(['raw', 'fresh', 'whole', 'plain', 'unprepared', 'uncooked', 'nfs', 'ns']);

/** Processed forms: wanted only when the search asks for them. */
const PROCESSED = [
  'dehydrated', 'powder', 'powdered', 'dried', 'canned', 'tinned', 'chips', 'crisps', 'flakes',
  'juice', 'nectar', 'syrup', 'puree', 'jam', 'jelly', 'babyfood', 'baby', 'pudding', 'candied',
  'pickled', 'frozen', 'fried', 'bread', 'cake', 'muffin', 'pie', 'cereal', 'bar', 'smoothie',
  'flavored', 'flavoured', 'concentrate', 'sweetened', 'sauce', 'spread', 'yogurt', 'yoghurt',
];

const JOINERS = new Set(['or', 'and', 'with', 'in', 'of', 'the', 'a', 'as', 'to']);

function singular(token: string): string {
  if (token.length > 3 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('oes')) return token.slice(0, -2);
  if (token.length > 2 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(singular);
}

/** What the food is, without number, joining words or "raw / fresh". */
export function coreTokens(name: string): string[] {
  return tokens(name).filter((token) => !PLAIN.has(token) && !JOINERS.has(token));
}

/** "banana" and "Bananas, raw" are the same food; "banana chips" is not. */
export function sameFood(a: string, b: string): boolean {
  const left = [...new Set(coreTokens(a))].sort();
  const right = [...new Set(coreTokens(b))].sort();
  return left.length > 0 && left.length === right.length && left.every((token, index) => token === right[index]);
}

/**
 * Points to add to a result's score for the form the food is in: the plain,
 * fresh form of what was asked for comes first, and a processed form the
 * person did not ask for drops well down.
 */
export function formAdjustment(query: string, name: string): number {
  const asked = new Set(tokens(query));
  const nameTokens = tokens(name);
  let points = 0;

  if (sameFood(query, name)) points += 25;
  if (nameTokens.some((token) => PLAIN.has(token) && !asked.has(token))) points += 10;
  const processed = PROCESSED.map(singular);
  if (nameTokens.some((token) => processed.includes(token) && !asked.has(token))) points -= 30;

  return points;
}
