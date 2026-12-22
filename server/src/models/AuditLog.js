import mongoose from 'mongoose';

const AuditLogSchema = new mongoose.Schema(
  {
    adminEmail: String,
    action: { type: String, required: true },
    siteId: mongoose.Schema.Types.ObjectId,
    siteName: String,
    meta: mongoose.Schema.Types.Mixed,
  },
  { timestamps: { createdAt: 'at', updatedAt: false } }
);
AuditLogSchema.index({ at: -1 });

export const AuditLog = mongoose.model('AuditLog', AuditLogSchema);

export function audit(req, action, site, meta) {
  return AuditLog.create({
    adminEmail: req.admin?.email,
    action,
    siteId: site?._id,
    siteName: site?.name,
    meta,
  }).catch((e) => console.error('[audit]', e.message));
}
