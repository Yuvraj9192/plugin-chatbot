import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A tool call that has to be completed in the visitor's browser:
 *  - mode "confirm": add/remove cart item, needs a click on Confirm first
 *  - mode "client":  read-only cart lookup, runs straight away in the browser
 */
const PendingActionSchema = new Schema(
  {
    siteId: { type: Schema.Types.ObjectId, required: true, index: true },
    conversationId: { type: String, required: true, index: true },
    subject: { type: String, required: true },
    mode: { type: String, enum: ['confirm', 'client'], required: true },
    tool: { type: String, required: true },
    callId: String,
    args: { type: Schema.Types.Mixed, default: {} },
    slots: { type: [Schema.Types.Mixed], default: [] }, // function responses for the model turn
    pausedIndex: { type: Number, required: true },
    summary: Schema.Types.Mixed,
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'awaiting_result', 'done', 'cancelled'],
      default: 'pending',
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, minimize: false }
);

PendingActionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export const PendingAction = mongoose.model('PendingAction', PendingActionSchema);
