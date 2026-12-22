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
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => { server.close(); server.closeAllConnections(); closeAll().finally(() => process.exit(0)); });
}
