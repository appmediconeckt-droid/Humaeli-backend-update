import User from '../models/User.js';
import { Clinic } from '../../models/clinicModels.js';
import { staffRoles } from '../../utils/clinicAccess.js';
import Session from '../../models/sessionModel.js';
import mongoose from 'mongoose';
import AuditLog from '../models/AuditLog.js';

const clinicsFor = async (doctorIds, staff) => {
  const clinicIds = [...new Set(staff.map(member => member.clinic_id).filter(Boolean).map(String))];
  const filters = [];
  if (doctorIds.length) filters.push({ doctor_id: { $in: doctorIds } });
  if (clinicIds.length) filters.push({ _id: { $in: clinicIds } });
  const clinics = filters.length ? await Clinic.find({ $or: filters }).select('_id doctor_id clinic_name').lean() : [];
  const byId = new Map(clinics.map(clinic => [String(clinic._id), clinic]));
  const byDoctor = new Map();
  for (const clinic of clinics) {
    const id = String(clinic.doctor_id);
    if (!byDoctor.has(id)) byDoctor.set(id, []);
    byDoctor.get(id).push({ _id: clinic._id, name: clinic.clinic_name });
  }
  return { byId, byDoctor };
};
const withClinic = (member, byId) => ({ ...member, clinicName: byId.get(String(member.clinic_id))?.clinic_name || null });

const logAccountAction = async (req, user, type, action, changes) => {
  try {
    await AuditLog.create({
      ...(req.user?.id && mongoose.isValidObjectId(req.user.id) ? { adminId: req.user.id } : {}),
      adminEmail: req.user?.email, action, entityType: type === 'doctor' ? 'DOCTOR' : 'STAFF',
      ...(type === 'staff' ? { staffRole: user.role } : {}),
      entityId: user._id, entityName: user.fullName, changes, ipAddress: req.ip,
    });
  } catch (error) { console.error('Doctor/staff audit log failed:', error.message); }
};

export const getDoctorStaffStats = async (req, res) => {
  try {
    const type = String(req.query.type || 'doctor').trim().toLowerCase();
    if (!['doctor', 'staff'].includes(type)) return res.status(400).json({ success: false, message: 'type must be doctor or staff' });
    const filter = { role: type === 'doctor' ? 'doctor' : { $in: staffRoles } };
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const [total, active, inactive, newThisMonth] = await Promise.all([
      User.countDocuments(filter),
      User.countDocuments({ ...filter, isActive: true }),
      User.countDocuments({ ...filter, isActive: false }),
      User.countDocuments({ ...filter, createdAt: { $gte: monthStart } }),
    ]);
    return res.json({ success: true, data: { total, active, inactive, newThisMonth } });
  } catch (error) {
    console.error('Doctor/staff statistics failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not load account summary' });
  }
};

export const getDoctorStaff = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const type = String(req.query.type || 'doctor').trim().toLowerCase();
    if (!['doctor', 'staff'].includes(type)) {
      return res.status(400).json({ success: false, message: 'type must be doctor or staff' });
    }
    const search = String(req.query.search || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchFilter = search ? { $or: [{ fullName: { $regex: search, $options: 'i' } }, { email: { $regex: search, $options: 'i' } }] } : {};
    if (type === 'staff') {
      const staffFilter = { role: { $in: staffRoles }, ...searchFilter };
      const [staff, total] = await Promise.all([
        User.find(staffFilter).select('fullName email phoneNumber phoneCountryCode role assignedDoctor clinic_id staffId isActive createdAt profilePhoto')
          .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        User.countDocuments(staffFilter),
      ]);
      const doctorIds = [...new Set(staff.filter(member => member.assignedDoctor).map(member => String(member.assignedDoctor)))];
      const doctors = doctorIds.length ? await User.find({ _id: { $in: doctorIds }, role: 'doctor' })
        .select('fullName email phoneNumber role isActive').lean() : [];
      const doctorsById = new Map(doctors.map(doctor => [String(doctor._id), doctor]));
      const { byId } = await clinicsFor([], staff);
      return res.json({
        success: true,
        data: staff.map(member => ({ ...withClinic(member, byId), doctor: doctorsById.get(String(member.assignedDoctor)) || null })),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    }
    const filter = { role: 'doctor', ...searchFilter };
    const [doctors, total] = await Promise.all([
      User.find(filter).select('fullName email phoneNumber phoneCountryCode role accountType qualification specialization isActive createdAt profilePhoto')
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    const staff = doctors.length ? await User.find({
      assignedDoctor: { $in: doctors.map(doctor => doctor._id) },
      role: { $in: staffRoles },
    }).select('fullName email phoneNumber phoneCountryCode role assignedDoctor clinic_id staffId isActive createdAt profilePhoto')
      .sort({ createdAt: -1, _id: -1 }).lean() : [];
    const { byId, byDoctor } = await clinicsFor(doctors.map(doctor => doctor._id), staff);
    const grouped = new Map(doctors.map(doctor => [String(doctor._id), []]));
    for (const member of staff) grouped.get(String(member.assignedDoctor))?.push(withClinic(member, byId));
    return res.json({
      success: true,
      data: doctors.map(doctor => ({ ...doctor, clinics: byDoctor.get(String(doctor._id)) || [], staff: grouped.get(String(doctor._id)), staffCount: grouped.get(String(doctor._id)).length })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    console.error('Admin doctor staff list failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not load doctors and staff' });
  }
};

export const updateDoctorStaff = async (req, res) => {
  try {
    const { type, id } = req.params;
    if (!['doctor', 'staff'].includes(type) || !mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid account' });
    const { fullName, email, phoneNumber, specialization } = req.body;
    if (typeof fullName !== 'string' || !fullName.trim() || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof phoneNumber !== 'string' || (type === 'doctor' && (!Array.isArray(specialization) || !specialization.every(v => typeof v === 'string')))) return res.status(400).json({ message: 'Invalid account details' });
    const user = await User.findOne({ _id: id, role: type === 'doctor' ? 'doctor' : { $in: staffRoles } });
    if (!user) return res.status(404).json({ message: 'Account not found' });
    const before = { fullName: user.fullName, email: user.email, phoneNumber: user.phoneNumber, ...(type === 'doctor' ? { specialization: [...(user.specialization || [])] } : {}) };
    user.fullName = fullName.trim(); user.email = email.trim().toLowerCase(); user.phoneNumber = phoneNumber.trim();
    if (type === 'doctor') user.specialization = specialization;
    await user.save();
    const changes = Object.fromEntries(Object.entries(before).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(user[key])).map(([key, value]) => [key, { from: value, to: user[key] }]));
    if (Object.keys(changes).length) await logAccountAction(req, user, type, 'UPDATE', changes);
    return res.json({ success: true });
  } catch (error) { return res.status(error.code === 11000 ? 409 : error.name === 'ValidationError' ? 400 : 500).json({ message: error.code === 11000 ? 'Email or phone already in use' : error.name === 'ValidationError' ? error.message : 'Unable to update account' }); }
};

export const setDoctorStaffStatus = async (req, res) => {
  try {
    const { type, id } = req.params;
    if (!['doctor', 'staff'].includes(type) || !mongoose.isValidObjectId(id) || typeof req.body.isActive !== 'boolean') return res.status(400).json({ message: 'Invalid account or status' });
    const user = await User.findOneAndUpdate({ _id: id, role: type === 'doctor' ? 'doctor' : { $in: staffRoles } }, { $set: { isActive: req.body.isActive } }, { new: false }).select('_id isActive fullName role');
    if (!user) return res.status(404).json({ message: 'Account not found' });
    if (user.isActive !== req.body.isActive) await logAccountAction(req, user, type, req.body.isActive ? 'ACTIVATE' : 'DEACTIVATE', { isActive: { from: user.isActive, to: req.body.isActive } });
    if (!req.body.isActive) await Session.updateMany({ userId: user._id, isActive: true }, { $set: { isActive: false, logoutAt: new Date() } });
    return res.json({ success: true, data: { _id: user._id, isActive: req.body.isActive } });
  } catch { return res.status(500).json({ message: 'Unable to update account status' }); }
};
