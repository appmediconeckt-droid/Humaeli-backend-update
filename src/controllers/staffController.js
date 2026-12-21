import { normalizeStaffPhone } from '../utils/staffPhone.js';
import bcrypt from 'bcryptjs';
import User from '../models/userModel.js';
import Session from '../models/sessionModel.js';
import Clinic from '../models/clinicModel.js';
import { getStrongPasswordError } from '../utils/passwordPolicy.js';
import { sendStaffWelcomeEmail } from '../services/staffWelcomeEmailService.js';
import { clinicPhotoPath } from '../services/clinicPhotoService.js';
import { handle, doctorScope, staffRoles, pick, fail } from '../utils/clinicAccess.js';

const fields = ['staffId', 'nursingLicense', 'shift', 'shiftTime', 'shiftStartTime', 'shiftEndTime', 'assignedWard', 'yearsOfExperience', 'qualifications', 'assistantId', 'department', 'supervisor', 'technicianId', 'labType', 'staffCertifications', 'housekeepingStaffId', 'assignedArea', 'housekeepingSupervisor', 'supervisorId', 'teamSize', 'responsibilities', 'managerId', 'employeesUnder', 'budgetResponsibility', 'billingId', 'softwareExpertise'];
const details = body => Object.fromEntries(fields.flatMap(key => {
  const snake = key.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
  const value = body[key] ?? body[snake];
  return value === undefined ? [] : [[key, value]];
}));
const scope = req => doctorScope(req, req.body?.doctor_id || req.query?.doctor_id);
const safe = user => { const data = user.toJSON(); delete data.walletCreditPaymentIds; delete data.walletAdjustmentIds; return data; };
const uploadedPhoto = file => ({ url: clinicPhotoPath(file),
  publicId: /^https?:\/\//i.test(file.path || '') ? file.filename : null,
  format: file.mimetype?.split('/')[1], bytes: file.size });
const ownedClinic = async (doctorId, clinicId) => {
  if (typeof clinicId !== 'string' || !clinicId.trim()) throw fail(400, 'Please select a clinic or hospital');
  const clinic = await Clinic.findOne({ _id: clinicId.trim(), doctor_id: doctorId });
  if (!clinic) throw fail(404, 'Clinic not found for this doctor');
  return clinic;
};
const parseStaffDate = (value, label, allowFuture = true) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw fail(400, `A valid ${label} is required`);
  const date = new Date(`${text}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text || (!allowFuture && text > new Date().toISOString().slice(0, 10))) {
    throw fail(400, `A valid ${label} is required`);
  }
  return date;
};
export const addStaff = handle(async (req, res) => {
  const assignedDoctor = await scope(req);
  const b = req.body;
  const role = String(b.role || '').toLowerCase();
  if (!staffRoles.includes(role)) throw fail(400, 'Invalid staff role');
  const passwordError = getStrongPasswordError(b.password);
  if (passwordError) throw fail(400, passwordError);
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail(400, 'A valid email is required');
  const dateOfBirth = parseStaffDate(b.date_of_birth ?? b.dateOfBirth, 'date of birth', false);
  const hireDate = parseStaffDate(b.hire_date ?? b.hireDate, 'hire date');
  const gender = String(b.gender || '').trim().toLowerCase();
  if (!['male', 'female', 'other'].includes(gender)) throw fail(400, 'A valid gender is required');
  let phone;
  try {
    phone = normalizeStaffPhone(b.phoneNumber || b.phone_number || b.contact_number, b.phoneCountryCode || '+91', b.phoneCountry);
  } catch (error) {
    throw fail(400, error.message);
  }
  const { phoneNumber, phoneCountryCode } = phone;
  if (await User.exists({ $or: [{ email }, { phoneNumber }] })) throw fail(409, 'Account already exists');
  const clinic = b.clinic_id !== undefined ? await ownedClinic(assignedDoctor, b.clinic_id) : null;
  const user = await User.create({ ...details(b), fullName: b.fullName || b.full_name || b.name, email,
    phoneNumber, phoneCountryCode, password: await bcrypt.hash(b.password, 10),
    role, assignedDoctor, dateOfBirth, gender, hireDate, ...(clinic ? { clinic_id: b.clinic_id.trim() } : {}),
    ...(req.file ? { profilePhoto: uploadedPhoto(req.file) } : {}),
    isActive: true, isEmailVerified: false, isPhoneVerified: false, profileCompleted: true });
  let emailSent = false;
  try {
    await sendStaffWelcomeEmail({ email, fullName: user.fullName, password: b.password });
    emailSent = true;
  } catch (error) {
    // The account already exists. Do not turn a mail outage into a failed
    // creation response or log an error that may contain the password.
    console.error('Staff welcome email delivery failed', {
      code: error.code || 'EMAIL_DELIVERY_FAILED', status: error.status || error.responseCode || null,
    });
  }
  res.status(201).json({ success: true,
    message: emailSent ? 'Staff account created' : 'Staff account created, but the temporary-password email could not be sent. Staff can use Forgot Password to set a password.',
    user: { ...safe(user), ...(clinic ? { clinic_name: clinic.clinic_name } : {}) }, emailSent });
});
export const resendStaffWelcomeEmail = handle(async (req, res) => {
  const assignedDoctor = await scope(req);
  const user = await User.findOne({ _id: req.params.id, assignedDoctor,
    role: { $in: staffRoles }, isActive: true }).select('+password');
  if (!user) throw fail(404, 'Staff member not found');
  const password = req.body?.password;
  if (typeof password !== 'string' || !await bcrypt.compare(password, user.password || '')) {
    throw fail(400, 'The temporary password no longer matches this account. Staff can use Forgot Password to set a new password.');
  }
  try {
    await sendStaffWelcomeEmail({ email: user.email, fullName: user.fullName, password });
  } catch (error) {
    console.error('Staff welcome email delivery failed', {
      code: error.code || 'EMAIL_DELIVERY_FAILED', status: error.status || error.responseCode || null,
    });
    return res.status(502).json({ success: false, emailSent: false,
      message: 'The login email could not be sent. Please try again shortly or use Forgot Password.' });
  }
  res.json({ success: true, emailSent: true, message: 'Staff login email sent' });
});
export const listStaff = handle(async (req, res) => {
  const doctorId = await scope(req);
  const users = await User.find({ assignedDoctor: doctorId, role: { $in: staffRoles }, isActive: true });
  const clinics = await Clinic.find({ doctor_id: doctorId });
  const names = new Map(clinics.map(clinic => [String(clinic._id || clinic.id), clinic.clinic_name]));
  const sessions = users.length ? await Session.find({ userId: { $in: users.map(user => user._id) } }).select('userId createdAt').lean() : [];
  const lastLogins = new Map();
  for (const session of sessions) {
    if (!session.createdAt) continue;
    const time = new Date(session.createdAt).getTime();
    const id = String(session.userId);
    if (Number.isFinite(time) && (!lastLogins.has(id) || time > lastLogins.get(id))) lastLogins.set(id, time);
  }
  res.json({ success: true, data: users.map(user => ({ ...safe(user), clinic_name: names.get(String(user.clinic_id || '')) || null,
    lastLogin: lastLogins.has(String(user._id)) ? new Date(lastLogins.get(String(user._id))) : null })) });
});
export const updateStaff = handle(async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw fail(400, 'Staff update details are required. Send JSON or multipart form data.');
  }
  const doctorId = await scope(req);
  const user = await User.findOne({ _id: req.params.id, assignedDoctor: doctorId, role: { $in: staffRoles } });
  if (!user) throw fail(404, 'Staff member not found');
  const clinic = req.body.clinic_id !== undefined ? await ownedClinic(doctorId, req.body.clinic_id) : null;
  if (clinic) user.clinic_id = req.body.clinic_id.trim();
  if (req.body.role !== undefined) {
    if (!staffRoles.includes(req.body.role)) throw fail(400, 'Invalid staff role');
    user.role = req.body.role;
  }
  Object.assign(user, details(req.body), pick(req.body, ['fullName']));
  if (req.body.isActive !== undefined) {
    const value = req.body.isActive;
    const isActive = req.is?.('multipart/form-data') && ['true', 'false'].includes(value) ? value === 'true' : value;
    if (typeof isActive !== 'boolean') throw fail(400, 'isActive must be a boolean');
    user.isActive = isActive;
  }
  if (req.file) user.profilePhoto = uploadedPhoto(req.file);
  await user.save();
  if (user.isActive === false) {
    await Session.updateMany({ userId: user._id, isActive: true }, { $set: { isActive: false, logoutAt: new Date() } });
  }
  res.json({ success: true, user: { ...safe(user), ...(clinic ? { clinic_name: clinic.clinic_name } : {}) } });
});
export const removeStaff = handle(async (req, res) => {
  const filter = { _id: req.params.id, assignedDoctor: await scope(req), role: { $in: staffRoles } };
  const user = await User.findOne(filter);
  if (!user) throw fail(404, 'Staff member not found');
  await Session.updateMany({ userId: user._id, isActive: true }, { $set: { isActive: false, logoutAt: new Date() } });
  const result = await User.deleteOne(filter);
  if (result.deletedCount !== 1) throw fail(404, 'Staff member not found');
  res.json({ success: true, message: 'Staff account deleted' });
});
