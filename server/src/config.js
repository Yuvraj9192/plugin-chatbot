import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;

function need(name) {
  const v = env[name];
  if (!v) throw new Error(`Missing required env var ${name} (see server/.env.example)`);
  return v;
}

function parseKey(v) {
  const buf = /^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64');
  if (buf.length !== 32) throw new Error('MASTER_KEY must be 32 bytes (64 hex chars or base64)');
  return buf;
}

const port = Number(env.PORT || 4000);
const trust = env.TRUST_PROXY;

export const config = {
  isProd: env.NODE_ENV === 'production',
  port,
  mongoUri: env.MONGO_URI || 'mongodb://127.0.0.1:27017/wp_chatbot',
  jwtSecret: need('JWT_SECRET'),
  masterKey: parseKey(need('MASTER_KEY')),
  publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  adminOrigins: (env.ADMIN_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  defaultModel: env.DEFAULT_GEMINI_MODEL || 'gemini-2.5-flash',
  retentionDays: Number(env.RETENTION_DAYS || 30),
  trustProxy: !trust ? false : Number.isNaN(Number(trust)) ? trust : Number(trust),
  allowPrivateUrls: env.ALLOW_PRIVATE_URLS === 'true',
  adminEmail: env.ADMIN_EMAIL || '',
  adminPassword: env.ADMIN_PASSWORD || '',
  adminDist: env.ADMIN_DIST || path.resolve(__dirname, '../../admin/dist'),
  pluginDir: env.PLUGIN_DIR || path.resolve(__dirname, '../../wp-plugin/ai-shop-assistant'),
  widgetFile: env.WIDGET_FILE || path.resolve(__dirname, '../../widget/widget.js'),
};
