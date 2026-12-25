import { createLlmFromConfig } from './agent/llm.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { createCtx } from './context.js';
import { createPgDb } from './db/index.js';

const db = createPgDb(config.databaseUrl);
const server = createApp(createCtx(db), createLlmFromConfig()).listen(config.port, () => console.log(`Twiggy API is running on port ${config.port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => void db.close().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref(); // do not wait for open streams
  });
}
