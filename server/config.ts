import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
const env = process.env;

// Tests create and delete databases, so while they run only throw-away names will do.
if (env.NODE_TEST_CONTEXT && !env.PA_CONTROL_DB?.startsWith('patest_')) throw new Error('Tests must import test/databases.ts before anything else from the server');

const controlDb = env.PA_CONTROL_DB ?? 'pa_control';
/** Databases to try things out on, never the real ones. */
const trial = controlDb.startsWith('patest_');

export const config = {
  adminUrl: env.PA_ADMIN_URL ?? `postgres://${encodeURIComponent(env.PGUSER ?? userInfo().username)}@localhost:5432/postgres`,
  controlDb,
  dbPrefix: env.PA_DB_PREFIX ?? 'pa_',
  host: env.PA_HOST ?? '127.0.0.1',
  port: Number(env.PA_PORT ?? 4400),
  allowedHosts: (env.PA_ALLOWED_HOSTS ?? 'localhost,127.0.0.1,[::1]').split(',').map((s) => s.trim().toLowerCase()),
  secureCookie: env.PA_SECURE_COOKIE === '1',
  sessionHours: 12,
  exitWithParent: env.PA_EXIT_WITH_PARENT === '1', // set by the Mac app
  /** Opens what PA keeps sealed in a database. It stays on this computer, so a copy of the database alone gives nothing away. */
  keyFile: trial ? join(tmpdir(), `${controlDb}.key`) : join(homedir(), process.platform === 'darwin' ? 'Library/Application Support/PA' : '.config/pa', 'secret.key'),
  /** Tests may name a stand-in for Google; PA itself always talks to the real one. */
  googleUrl: trial ? env.PA_GOOGLE_URL : undefined,
};
