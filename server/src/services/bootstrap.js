import bcrypt from 'bcryptjs';
import { Admin } from '../models/Admin.js';
import { config } from '../config.js';

export async function createAdmin(email, password, name = 'Admin') {
  const passwordHash = await bcrypt.hash(password, 12);
  return Admin.findOneAndUpdate({ email: email.toLowerCase() }, { $set: { passwordHash, name } }, { upsert: true, new: true });
}

/** Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD when none exists yet. */
export async function ensureAdmin() {
  if (await Admin.estimatedDocumentCount()) return;
  if (!config.adminEmail || !config.adminPassword) {
    console.warn('[bootstrap] No admin exists. Set ADMIN_EMAIL and ADMIN_PASSWORD, or run `npm run seed:admin`.');
    return;
  }
  await createAdmin(config.adminEmail, config.adminPassword);
  console.log(`[bootstrap] Created admin ${config.adminEmail}`);
}
