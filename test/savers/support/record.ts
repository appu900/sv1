import * as fs from 'fs';
import * as path from 'path';

/**
 * Writes a real sv1 response into `$SAVERS_FIXTURES_OUT/<file>.json` under `key` (npm run savers:fixtures:write sets
 * it to `$SAVERS_MASTER_DIR/contracts/fixtures/sv1`). A no-op in normal test runs.
 */
export function recordFixture(file: string, key: string, body: unknown): void {
  const out = process.env.SAVERS_FIXTURES_OUT;
  if (!out) return;
  fs.mkdirSync(out, { recursive: true });
  const p = path.join(out, `${file}.json`);
  const current = fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>) : {};
  current[key] = body;
  fs.writeFileSync(p, JSON.stringify(current, null, 2) + '\n');
}
