import User from '../models/User.js';
import { staffRoles } from '../../utils/clinicAccess.js';

export const getDoctorStaff = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const type = String(req.query.type || 'doctor').trim().toLowerCase();
    if (!['doctor', 'staff'].includes(type)) {
      return res.status(400).json({ success: false, message: 'type must be doctor or staff' });
    }
    if (type === 'staff') {
      const staffFilter = { role: { $in: staffRoles } };
      const [staff, total] = await Promise.all([
        User.find(staffFilter).select('fullName email phoneNumber phoneCountryCode role assignedDoctor clinic_id staffId isActive createdAt')
          .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        User.countDocuments(staffFilter),
      ]);
      const doctorIds = [...new Set(staff.filter(member => member.assignedDoctor).map(member => String(member.assignedDoctor)))];
      const doctors = doctorIds.length ? await User.find({ _id: { $in: doctorIds }, role: 'doctor' })
        .select('fullName email phoneNumber role isActive').lean() : [];
      const doctorsById = new Map(doctors.map(doctor => [String(doctor._id), doctor]));
      return res.json({
        success: true,
        data: staff.map(member => ({ ...member, doctor: doctorsById.get(String(member.assignedDoctor)) || null })),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    }
    const filter = { role: 'doctor' };
    const [doctors, total] = await Promise.all([
      User.find(filter).select('fullName email phoneNumber phoneCountryCode role accountType qualification specialization isActive createdAt')
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    const staff = doctors.length ? await User.find({
      assignedDoctor: { $in: doctors.map(doctor => doctor._id) },
      role: { $in: staffRoles },
    }).select('fullName email phoneNumber phoneCountryCode role assignedDoctor clinic_id staffId isActive createdAt')
      .sort({ createdAt: -1, _id: -1 }).lean() : [];
    const grouped = new Map(doctors.map(doctor => [String(doctor._id), []]));
    for (const member of staff) grouped.get(String(member.assignedDoctor))?.push(member);
    return res.json({
      success: true,
      data: doctors.map(doctor => ({ ...doctor, staff: grouped.get(String(doctor._id)), staffCount: grouped.get(String(doctor._id)).length })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    console.error('Admin doctor staff list failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not load doctors and staff' });
  }
};
