/**
 * Jest setup for every Savers spec that touches Mongo / Redis, and for the e2e configs (V0).
 *
 * 1. Loads `.env.test` OVER anything already in process.env (the real `.env` is never read).
 * 2. Refuses to run unless Mongo is local with a db name ending `_test` and Redis is local (scripts/assert-test-db.ts).
 * 3. Moves the working directory to an empty scratch folder, so `ConfigModule.forRoot()` (which reads `.env` from the
 *    working directory) can never pick up the repo's production `.env`.
 */
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assertTestEnvironment } from '../scripts/assert-test-db';

const repoRoot = path.resolve(__dirname, '..');
const parsed = dotenv.parse(fs.readFileSync(path.join(repoRoot, '.env.test')));
for (const [key, value] of Object.entries(parsed)) process.env[key] = value;

assertTestEnvironment(process.env);

const scratch = path.join(os.tmpdir(), 'sv1-test-cwd');
fs.mkdirSync(scratch, { recursive: true });
if (fs.existsSync(path.join(scratch, '.env'))) throw new Error('scratch test folder must not hold a .env');
process.chdir(scratch);
