import { buildApp } from './api/app.ts';
import { loadConfig } from './config.ts';
import { systemSecrets } from './connections/secrets.ts';

const config = loadConfig();
const app = await buildApp({
  dbPath: config.dbPath, samplePath: config.samplePath, worktrees: config.worktrees, secrets: systemSecrets, ports: [config.port, config.webPort], fakeSpeed: config.fakeSpeed, logger: true,
});
await app.listen({ host: '127.0.0.1', port: config.port });
console.log(`Orca sunucusu hazır: http://127.0.0.1:${config.port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void app.close().then(() => process.exit(0)); });
}
