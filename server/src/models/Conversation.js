import mongoose from 'mongoose';
import { config } from '../config.js';

const { Schema } = mongoose;

const ConversationSchema = new Schema(
  {
    siteId: { type: Schema.Types.ObjectId, ref: 'Site', required: true },
    conversationId: { type: String, required: true },
    subject: { type: String, required: true }, // "u:<wpUserId>" or "guest"
    // Raw Gemini contents (kept verbatim, including thought signatures).
    history: { type: [Schema.Types.Mixed], default: [] },
    // Human-readable log shown in the admin panel.
    transcript: { type: [Schema.Types.Mixed], default: [] },
    messageCount: { type: Number, default: 0 },
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
    lastMessageAt: Date,
  },
  { timestamps: true, minimize: false }
);

ConversationSchema.index({ siteId: 1, conversationId: 1 }, { unique: true });
ConversationSchema.index({ siteId: 1, lastMessageAt: -1 });
// Retention: conversations disappear N days after their last update.
ConversationSchema.index({ updatedAt: 1 }, { expireAfterSeconds: config.retentionDays * 86400 });

export const Conversation = mongoose.model('Conversation', ConversationSchema);
