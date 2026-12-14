/**
 * npm run savers:fixtures:write (V1 task, API_HANDOFF §1.3)
 *
 * Re-runs the Savers e2e specs against the LOCAL TEST DB with fixture recording on: every §G response they produce is
 * written to `$SAVERS_MASTER_DIR/contracts/fixtures/sv1/`. Then run the master's scripts/sync-docs.sh.
 * Skipped (exit 0) when SAVERS_MASTER_DIR is unset (developer-machine setting only).
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const master = process.env.SAVERS_MASTER_DIR?.trim();
if (!master) {
  console.log('savers:fixtures:write skipped: SAVERS_MASTER_DIR is not set (path to the savers-milestones folder).');
  process.exit(0);
}
const fixtures = path.resolve(master, 'contracts', 'fixtures');
if (!fs.existsSync(path.join(fixtures, 'README.md'))) {
  console.error(
    `savers:fixtures:write: ${fixtures} is not the master fixtures folder (no README.md). Nothing written.`,
  );
  process.exit(1);
}
const out = path.join(fixtures, 'sv1');
fs.mkdirSync(out, { recursive: true });
const run = spawnSync('npx', ['jest', '-c', 'test/jest-e2e-savers.json', '--runInBand'], {
  stdio: 'inherit',
  env: { ...process.env, SAVERS_FIXTURES_OUT: out },
});
if (run.status !== 0) {
  console.error('savers:fixtures:write: specs failed; fixtures may be partial. Fix the specs and run again.');
  process.exit(run.status ?? 1);
}
console.log(`sv1 fixtures written to ${out}. Next: ${path.resolve(master, 'scripts', 'sync-docs.sh')}`);
