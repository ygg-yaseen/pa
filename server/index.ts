import { createApp } from './app.ts';
import { config } from './config.ts';
import { closeAll, initControl } from './db.ts';

try {
  await initControl();
} catch (e) {
  console.error(`Could not reach PostgreSQL: ${(e as Error).message}\nIs it running? See PA_ADMIN_URL in .env.example.`);
  process.exit(1);
}
const server = createApp().listen(config.port, config.host, () => console.log(`PA is running at http://localhost:${config.port}`));
const stop = () => { server.close(); server.closeAllConnections(); closeAll().finally(() => process.exit(0)); };
process.once('SIGINT', stop).once('SIGTERM', stop);
// The Mac app keeps this input open, so it ends when the app does, even after a crash.
if (config.exitWithParent) process.stdin.once('end', stop).resume();
