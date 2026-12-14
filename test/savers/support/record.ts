import * as fs from 'fs';
import * as path from 'path';

const COMMITTED = path.join(__dirname, '../../../docs/savers/contracts/fixtures/sv1');

type Shape = 'null' | 'array' | 'object' | 'string' | 'number' | 'boolean' | 'undefined';
const kind = (v: unknown): Shape => (v === null ? 'null' : Array.isArray(v) ? 'array' : (typeof v as Shape));

/**
 * Differences between the shape of `actual` and `expected`: the same keys at every level, the same JSON type for every
 * value; `null` matches any type (nullable fields); arrays compare their first elements when both have one.
 */
export function shapeDiff(actual: unknown, expected: unknown, at = '$'): string[] {
  const a = kind(actual);
  const e = kind(expected);
  if (a === 'null' || e === 'null') return [];
  if (a !== e) return [`${at}: ${a} where the contract has ${e}`];
  if (a === 'array') {
    const [x] = actual as unknown[];
    const [y] = expected as unknown[];
    return x === undefined || y === undefined ? [] : shapeDiff(x, y, `${at}[0]`);
  }
  if (a !== 'object') return [];
  const ao = actual as Record<string, unknown>;
  const eo = expected as Record<string, unknown>;
  const out: string[] = [];
  for (const k of Object.keys(eo)) if (!(k in ao)) out.push(`${at}.${k}: missing (in the contract)`);
  for (const k of Object.keys(ao)) if (!(k in eo)) out.push(`${at}.${k}: not in the contract`);
  for (const k of Object.keys(eo)) if (k in ao) out.push(...shapeDiff(ao[k], eo[k], `${at}.${k}`));
  return out;
}

/**
 * Every real sv1 response a spec records is a §G contract check (V8):
 * - `npm run savers:fixtures:write` (SAVERS_FIXTURES_OUT set) writes it to `$SAVERS_FIXTURES_OUT/<file>.json` under `key`;
 * - every other run compares its shape with the committed `docs/savers/contracts/fixtures/sv1/<file>.json` (what the
 *   app team builds against) and fails on any added, missing or retyped field.
 */
export function recordFixture(file: string, key: string, body: unknown): void {
  const out = process.env.SAVERS_FIXTURES_OUT;
  if (!out) {
    const p = path.join(COMMITTED, `${file}.json`);
    if (!fs.existsSync(p))
      throw new Error(`contract fixture sv1/${file}.json is missing: run npm run savers:fixtures:write`);
    const committed = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>;
    if (!(key in committed)) throw new Error(`contract fixture sv1/${file}.json has no "${key}"`);
    const diff = shapeDiff(body, committed[key]);
    if (diff.length) throw new Error(`sv1/${file}.json ${key} no longer matches the contract:\n  ${diff.join('\n  ')}`);
    return;
  }
  fs.mkdirSync(out, { recursive: true });
  const p = path.join(out, `${file}.json`);
  const current = fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>) : {};
  current[key] = body;
  fs.writeFileSync(p, JSON.stringify(current, null, 2) + '\n');
}
