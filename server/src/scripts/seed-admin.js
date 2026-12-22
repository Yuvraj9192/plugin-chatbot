import mongoose from 'mongoose';
import { connectDb } from '../db.js';
import { createAdmin } from '../services/bootstrap.js';

const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 10) {
  console.error('Usage: npm run seed:admin -- <email> <password (10+ chars)>');
  process.exit(1);
}
await connectDb();
await createAdmin(email, password);
console.log(`Admin ${email} saved.`);
await mongoose.disconnect();
