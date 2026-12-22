import mongoose from 'mongoose';
import { config } from './config.js';
import { connectDb } from './db.js';
import { createApp } from './app.js';
import { ensureAdmin } from './services/bootstrap.js';

await connectDb();
await ensureAdmin();

const server = createApp().listen(config.port, () => {
  console.log(`[server] listening on :${config.port}  (public url: ${config.publicUrl})`);
});

async function shutdown(signal) {
  console.log(`[server] ${signal}, shutting down`);
  server.close();
  await mongoose.disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
