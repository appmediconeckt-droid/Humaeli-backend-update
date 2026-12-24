import express from 'express';
import multer from 'multer';
import FestivalTheme from '../models/FestivalTheme.js';
import AuditLog from '../admin/models/AuditLog.js';
import { verifyAdminToken } from '../admin/middleware/simpleAdminAuth.js';
import cloudinary from '../config/cloudinary.js';
import { selectFestivalTheme, nextFestivalThemeChange, festivalThemeStatus } from '../services/festivalThemeSelection.js';

const router = express.Router();
const themeListeners = new Set();
const notifyThemeChange = () => { for (const response of themeListeners) response.write('event: theme-change\ndata: {}\n\n'); };
const allowedPlatforms = ['web', 'android', 'ios'];
const allowedRoles = ['public', 'user', 'doctor', 'consultant', 'receptionist', 'staff', 'admin', 'super_admin'];
const colorKeys = ['primary', 'secondary', 'accent', 'background', 'headerBackground', 'headerText', 'footerBackground', 'border', 'gradientStart', 'gradientEnd', 'prescription'];
const assetKeys = ['logo', 'desktopBanner', 'mobileBanner', 'icon', 'header', 'footer', 'login', 'dashboard', 'popup', 'prescriptionHeader', 'prescriptionFooter'];
const presetNames = new Set(['christmas', 'diwali', 'holi', 'new_year', 'eid', 'raksha_bandhan', 'ganesh_chaturthi', 'navratri', 'dussehra', 'janmashtami', 'makar_sankranti', 'republic_day', 'independence_day', 'international_yoga_day', 'world_mental_health_day', 'custom_festival']);
const isAssetUrl = value => {
  if (typeof value !== 'string' || value.length >= 1000) return false;
  if (/^https:\/\/res\.cloudinary\.com\//.test(value)) return true;
  const match = value.match(/^\/api\/festival-assets\/(logos|banners)\/([a-z_]+)\.png$/);
  return Boolean(match && presetNames.has(match[2]));
};
const fields = ['name', 'festival', 'greetingTitle', 'greetingDescription', 'platforms', 'roles', 'countries', 'regions', 'languages', 'sections', 'colors', 'assets', 'startAt', 'endAt', 'timezone', 'priority'];
const owner = (req, res, next) => req.user.role === 'superadmin' ? next() : res.status(403).json({ success: false, message: 'Superadmin access required' });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const textArray = (v, allowed) => Array.isArray(v) && v.length <= 100 && v.every(x => typeof x === 'string' && x.length > 0 && x.length <= 80 && (!allowed || allowed.includes(x)));
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !fields.includes(k))) throw new Error('Invalid theme fields');
  for (const key of ['name', 'festival']) if (typeof input[key] !== 'string' || !input[key].trim() || input[key].length > 120) throw new Error(`${key} is required`);
  for (const key of ['greetingTitle', 'greetingDescription']) if (input[key] != null && (typeof input[key] !== 'string' || input[key].length > (key === 'greetingTitle' ? 150 : 500))) throw new Error(`Invalid ${key}`);
  for (const [key, values] of [['platforms', allowedPlatforms], ['roles', allowedRoles], ['countries', null], ['regions', null], ['languages', null]]) if (!textArray(input[key] || [], values) || (['platforms', 'roles'].includes(key) && !input[key]?.length)) throw new Error(`Invalid ${key}`);
  const start = new Date(input.startAt), end = new Date(input.endAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end) throw new Error('Start and end dates are invalid');
  if (!Number.isInteger(input.priority ?? 0) || Math.abs(input.priority ?? 0) > 1000) throw new Error('Invalid priority');
  try { new Intl.DateTimeFormat('en', { timeZone: input.timezone || 'Asia/Kolkata' }); } catch { throw new Error('Invalid time zone'); }
  for (const [key, keys, check] of [
    ['colors', colorKeys, v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)],
    ['assets', assetKeys, isAssetUrl],
    ['sections', null, v => typeof v === 'boolean'],
  ]) {
    const object = input[key] || {};
    if (typeof object !== 'object' || Array.isArray(object) || Object.keys(object).length > 100 || Object.entries(object).some(([k, v]) => !/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(k) || (keys && !keys.includes(k)) || !check(v) || (key === 'assets' && /\/video\/upload\//.test(v) && !['desktopBanner', 'mobileBanner', 'login'].includes(k)))) throw new Error(`Invalid ${key}`);
  }
  return Object.fromEntries(fields.filter(k => input[k] !== undefined).map(k => [k, input[k]]));
}
const publicTheme = theme => {
  const result = { id: String(theme._id), version: theme.version, publishedAt: theme.publishedAt };
  for (const key of fields) if (!['countries', 'regions', 'languages', 'priority'].includes(key)) result[key] = theme[key];
  return result;
};
const audit = (req, action, theme) => AuditLog.create({ adminEmail: req.user.email, actorEmail: req.user.email, actorRole: req.user.role, action, entityType: 'SETTINGS', entityId: theme._id, entityName: theme.name, ipAddress: req.ip, details: 'Festival theme' });
const idCheck = (req, res, next) => /^[a-f\d]{24}$/i.test(req.params.id) ? next() : res.status(400).json({ success: false, message: 'Invalid theme ID' });

router.get('/active', wrap(async (req, res) => {
  const { platform, role, country, region, language } = req.query;
  if (!allowedPlatforms.includes(platform) || !allowedRoles.includes(role) || [country, region, language].some(v => v !== undefined && (typeof v !== 'string' || v.length > 80))) return res.status(400).json({ success: false, message: 'Valid platform and role are required' });
  const themes = await FestivalTheme.find({ status: 'published' }).lean();
  const context = { platform, role, country, region, language };
  const now = new Date();
  const theme = selectFestivalTheme(themes, context, now);
  const result = theme ? publicTheme(theme) : null;
  // Branding follows the most recently published applicable theme for the
  // same festival, including an intentionally empty logo after removal.
  if (role === 'public' && result) {
    const branding = themes.filter(candidate => candidate.festival === theme.festival && selectFestivalTheme([candidate], context, now))
      .sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0) || String(a._id).localeCompare(String(b._id)))[0];
    result.assets = { ...result.assets };
    if (branding?.assets?.logo) result.assets.logo = branding.assets.logo;
    else delete result.assets.logo;
  }
  // Preset artwork is not an admin-uploaded brand logo. Public pages should
  // fall back to their normal branding when no custom logo is configured.
  if (role === 'public' && /^\/api\/festival-assets\/logos\//.test(result?.assets?.logo || '')) {
    result.assets = { ...result.assets };
    delete result.assets.logo;
  }
  // A public icon can be configured in a separate active theme.
  if (role === 'public' && result && !result.assets?.icon) {
    const brandingTheme = selectFestivalTheme(themes.filter(candidate => candidate.assets?.icon), context, now);
    if (brandingTheme) {
      const assets = { ...result.assets, icon: brandingTheme.assets.icon };
      result.assets = assets;
    }
  }
  // A public branding theme may overlap a separately scheduled login theme.
  // Preserve explicit disablement and fill only the missing login background.
  if (role === 'public' && result && !result.assets?.login && result.sections?.login !== false) {
    const loginTheme = selectFestivalTheme(themes.filter(candidate => candidate.assets?.login && candidate.sections?.login), context, now);
    if (loginTheme) {
      result.assets = { ...result.assets, login: loginTheme.assets.login };
      result.sections = { ...result.sections, login: true };
    }
  }
  res.set('Cache-Control', 'no-store').json({ success: true, theme: result, serverTime: now.toISOString(), nextChangeAt: nextFestivalThemeChange(themes, context, now) });
}));

router.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write(': connected\n\n');
  themeListeners.add(res);
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 25000);
  req.on('close', () => { clearInterval(heartbeat); themeListeners.delete(res); });
});

router.use(verifyAdminToken, owner);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024, files: 1 } });
router.post('/assets', (req, res, next) => upload.single('file')(req, res, e => e ? res.status(400).json({ success: false, message: 'Upload one file up to 30 MB' }) : next()), wrap(async (req, res) => {
  const b = req.file?.buffer;
  const png = b?.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpg = b?.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  const webp = b?.subarray(0, 4).toString() === 'RIFF' && b?.subarray(8, 12).toString() === 'WEBP';
  const mp4 = b?.length >= 12 && b.subarray(4, 8).toString() === 'ftyp';
  const webm = b?.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
  const video = mp4 || webm;
  if (!png && !jpg && !webp && !video) return res.status(400).json({ success: false, message: 'Only PNG, JPEG, WebP, MP4 and WebM files are supported' });
  if (video && !['desktopBanner', 'mobileBanner', 'login'].includes(req.body.assetKey)) return res.status(400).json({ success: false, message: 'Video is supported only for banners and login backgrounds' });
  if (!video && b.length > 5 * 1024 * 1024) return res.status(400).json({ success: false, message: 'Images must be 5 MB or smaller' });
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) return res.status(503).json({ success: false, message: 'Image storage is not configured' });
  const result = await new Promise((resolve, reject) => { const stream = cloudinary.uploader.upload_stream({ folder: 'festival-themes', resource_type: video ? 'video' : 'image', ...(video ? {} : { transformation: [{ width: 2400, height: 2400, crop: 'limit' }] }) }, (err, data) => err ? reject(err) : resolve(data)); stream.end(b); });
  res.status(201).json({ success: true, url: result.secure_url });
}));
router.get('/', wrap(async (_req, res) => {
  const themes = await FestivalTheme.find({}).sort({ createdAt: -1 }).lean();
  const now = new Date();
  res.json({ success: true, themes: themes.map(theme => ({ ...theme, effectiveStatus: festivalThemeStatus(theme, now) })), serverTime: now.toISOString() });
}));
router.post('/', wrap(async (req, res) => {
  let data; try { data = validate(req.body); } catch (e) { return res.status(400).json({ success: false, message: e.message }); }
  const theme = await FestivalTheme.create({ ...data, createdBy: req.user.email, updatedBy: req.user.email });
  await audit(req, 'CREATE', theme); res.status(201).json({ success: true, theme });
}));
router.get('/:id', idCheck, wrap(async (req, res) => { const theme = await FestivalTheme.findById(req.params.id); if (!theme) return res.status(404).json({ success: false, message: 'Theme not found' }); res.json({ success: true, theme }); }));
router.patch('/:id', idCheck, wrap(async (req, res) => {
  const theme = await FestivalTheme.findById(req.params.id); if (!theme) return res.status(404).json({ success: false, message: 'Theme not found' });
  if (theme.status === 'published') return res.status(409).json({ success: false, message: 'Deactivate the theme before editing' });
  let data; try { const current = Object.fromEntries(fields.map(k => [k, theme[k]]).filter(([, v]) => v !== undefined)); data = validate({ ...current, ...req.body }); } catch (e) { return res.status(400).json({ success: false, message: e.message }); }
  Object.assign(theme, data, { updatedBy: req.user.email, version: theme.version + 1 }); await theme.save(); await audit(req, 'UPDATE', theme); res.json({ success: true, theme });
}));
router.delete('/:id', idCheck, wrap(async (req, res) => { const theme = await FestivalTheme.findById(req.params.id); if (!theme) return res.status(404).json({ success: false, message: 'Theme not found' }); if (theme.status === 'published') return res.status(409).json({ success: false, message: 'Deactivate the theme before deleting' }); await audit(req, 'DELETE', theme); await FestivalTheme.deleteOne({ _id: theme._id }); res.json({ success: true }); }));
for (const [action, status] of [['publish', 'published'], ['activate', 'published'], ['deactivate', 'inactive']]) router.post(`/:id/${action}`, idCheck, wrap(async (req, res) => { const theme = await FestivalTheme.findById(req.params.id); if (!theme) return res.status(404).json({ success: false, message: 'Theme not found' }); if (status === 'published' && new Date(theme.endAt) <= new Date()) return res.status(400).json({ success: false, message: 'The end date must be in the future' }); theme.status = status; theme.updatedBy = req.user.email; if (status === 'published') theme.publishedAt = new Date(); await theme.save(); notifyThemeChange(); await audit(req, status === 'published' ? 'ACTIVATE' : 'DEACTIVATE', theme); res.json({ success: true, theme }); }));
router.post('/:id/duplicate', idCheck, wrap(async (req, res) => { const original = await FestivalTheme.findById(req.params.id).lean(); if (!original) return res.status(404).json({ success: false, message: 'Theme not found' }); const data = Object.fromEntries(fields.map(k => [k, original[k]]).filter(([, v]) => v !== undefined)); data.name = `${data.name.slice(0, 110)} copy`; const theme = await FestivalTheme.create({ ...data, createdBy: req.user.email, updatedBy: req.user.email }); await audit(req, 'CREATE', theme); res.status(201).json({ success: true, theme }); }));
router.use((error, _req, res, _next) => { console.error('Festival theme error:', error.message); res.status(500).json({ success: false, message: 'Festival theme request failed' }); });
export default router;
