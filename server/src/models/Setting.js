import mongoose from 'mongoose';

const SettingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: mongoose.Schema.Types.Mixed,
});

export const Setting = mongoose.model('Setting', SettingSchema);

let cache = { at: 0, value: false };
/** Global kill switch, cached for 10s so chat requests don't hit the DB each time. */
export async function isKillSwitchOn() {
  if (Date.now() - cache.at < 10_000) return cache.value;
  const doc = await Setting.findOne({ key: 'killSwitch' }).lean();
  cache = { at: Date.now(), value: Boolean(doc?.value) };
  return cache.value;
}
export async function setKillSwitch(on) {
  await Setting.updateOne({ key: 'killSwitch' }, { $set: { value: Boolean(on) } }, { upsert: true });
  cache = { at: Date.now(), value: Boolean(on) };
}
