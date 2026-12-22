import mongoose from 'mongoose';
import { config } from '../config.js';

const { Schema } = mongoose;

const SiteSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    url: { type: String, required: true, unique: true },
    platform: { type: String, enum: ['woocommerce'], default: 'woocommerce' },
    status: { type: String, enum: ['pending', 'active', 'suspended'], default: 'pending', index: true },

    // Encrypted at rest (AES-256-GCM). Never selected by default.
    geminiKeyEnc: { type: String, required: true, select: false },
    geminiKeyLast4: String,
    pluginSecretEnc: { type: String, required: true, select: false },

    model: { type: String, default: () => config.defaultModel },
    settings: {
      botName: { type: String, default: 'Shop Assistant', maxlength: 40 },
      welcomeMessage: { type: String, default: 'Hi! Tell me what you are looking for and I will find it.', maxlength: 300 },
      persona: { type: String, default: '', maxlength: 1500 },
      themeColor: { type: String, default: '#0b6e5b' },
      position: { type: String, enum: ['right', 'left'], default: 'right' },
      rateLimitPerMin: { type: Number, default: 20, min: 1, max: 600 },
      dailyMessageCap: { type: Number, default: 0, min: 0 }, // 0 = unlimited
      maxMessageChars: { type: Number, default: 600, min: 50, max: 4000 },
    },
    health: {
      ok: Boolean,
      checkedAt: Date,
      error: String,
      wpVersion: String,
      wcVersion: String,
      pluginVersion: String,
      currency: String,
      storeName: String,
    },
    lastError: { code: String, message: String, at: Date },
    lastActiveAt: Date,
  },
  { timestamps: true }
);

SiteSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = String(ret._id);
    ret.hasGeminiKey = Boolean(ret.geminiKeyLast4);
    delete ret._id;
    delete ret.__v;
    delete ret.geminiKeyEnc;
    delete ret.pluginSecretEnc;
    return ret;
  },
});

export const Site = mongoose.model('Site', SiteSchema);
export const withSecrets = (query) => query.select('+geminiKeyEnc +pluginSecretEnc');
