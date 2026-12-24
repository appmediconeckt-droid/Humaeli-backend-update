import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { authMiddleware } from '../middleware/authMiddleware.js';
import SupportTicket from '../admin/models/SupportTicket.js';
import cloudinary from '../config/cloudinary.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
const types = new Set(['BUG_REPORT', 'FEATURE_REQUEST', 'UI_UX_IMPROVEMENT', 'TECHNICAL_ISSUE', 'GENERAL_FEEDBACK', 'OTHER']);
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
function fileType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { mime: 'image/png', resourceType: 'image', ext: 'png' };
  if (buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return { mime: 'image/jpeg', resourceType: 'image', ext: 'jpg' };
  if (buffer.subarray(0, 5).toString() === '%PDF-') return { mime: 'application/pdf', resourceType: 'raw', ext: 'pdf' };
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString() === 'ftyp') return { mime: 'video/mp4', resourceType: 'video', ext: 'mp4' };
  return null;
}
router.post('/', authMiddleware, rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: req => String(req.userId) }), (req, res, next) => upload.single('attachment')(req, res, error => error ? res.status(400).json({ success: false, message: 'Upload one file up to 20 MB.' }) : next()), async (req, res) => {
  const { requestType, subject, description, priority = 'NORMAL', platform = 'Web' } = req.body || {};
  if (!types.has(requestType) || !['LOW', 'NORMAL', 'HIGH'].includes(priority) || !['Web', 'Android', 'iOS'].includes(platform) || typeof subject !== 'string' || subject.trim().length < 3 || subject.length > 120 || typeof description !== 'string' || description.trim().length < 10 || description.length > 5000 || (req.body.module && (typeof req.body.module !== 'string' || req.body.module.length > 100))) {
    return res.status(400).json({ success: false, message: 'Please check the request type, subject and description.' });
  }
  const detected = req.file && fileType(req.file.buffer);
  if (req.file && !detected) return res.status(400).json({ success: false, message: 'Only JPG, PNG, PDF and MP4 attachments are supported.' });
  let uploaded;
  try {
    if (req.file) {
      if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) return res.status(503).json({ success: false, message: 'Attachment storage is unavailable. Please try again later.' });
      const publicId = `feedback/${crypto.randomBytes(16).toString('hex')}${detected.resourceType === 'raw' ? '.pdf' : ''}`;
      uploaded = await new Promise((resolve, reject) => { const stream = cloudinary.uploader.upload_stream({ public_id: publicId, resource_type: detected.resourceType, type: 'authenticated', overwrite: false }, (err, result) => err ? reject(err) : resolve(result)); stream.end(req.file.buffer); });
    }
    const number = `SUP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const role = String(req.user?.accountRole === 'doctor' ? 'doctor' : req.userRole || req.user?.role || 'user').slice(0, 40);
    const anonymousSender = 'anonymous@feedback.invalid';
    await SupportTicket.create({ ticketNumber: number, userId: null, requesterName: 'Anonymous feedback', requesterEmail: anonymousSender, subject: subject.trim(), status: 'PENDING', priority, source: 'MANUAL', messages: [{ direction: 'INBOUND', from: anonymousSender, body: description.trim() }], feedback: { submitterId: req.userId, requestType, module: clean(req.body.module, 100), role, platform, appVersion: clean(req.body.appVersion, 40), buildNumber: clean(req.body.buildNumber, 40), deviceModel: clean(req.body.deviceModel, 100), osVersion: clean(req.body.osVersion, 100), attachment: uploaded ? { publicId: uploaded.public_id, resourceType: detected.resourceType, name: `attachment.${detected.ext}`, mime: detected.mime } : undefined }, unreadByAdmin: true, lastMessageAt: new Date() });
    return res.status(201).json({ success: true, requestId: number, ticketNumber: number, status: 'PENDING' });
  } catch (error) {
    if (uploaded?.public_id) try { await cloudinary.uploader.destroy(uploaded.public_id, { resource_type: detected.resourceType, type: 'authenticated' }); } catch { /* Cleanup can be retried by storage maintenance. */ }
    console.error('Feedback submission failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not send your request. Please try again.' });
  }
});
export default router;
