import mongoose from 'mongoose';

const { Schema } = mongoose;

const UsageDailySchema = new Schema({
  siteId: { type: Schema.Types.ObjectId, required: true },
  date: { type: String, required: true }, // YYYY-MM-DD (UTC)
  messages: { type: Number, default: 0 },
  tokensIn: { type: Number, default: 0 },
  tokensOut: { type: Number, default: 0 },
  toolCalls: { type: Number, default: 0 },
  errorCount: { type: Number, default: 0 }, // not `errors`: reserved by Mongoose
});
UsageDailySchema.index({ siteId: 1, date: 1 }, { unique: true });

export const UsageDaily = mongoose.model('UsageDaily', UsageDailySchema);
