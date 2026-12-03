import mongoose from '../persistence/mongoose.js';
import User from '../models/userModel.js';
import Appointment from '../models/appointmentModel.js';
import { FollowUp, WalkinAppointment } from '../models/clinicModels.js';
import { handle, doctorScope, receptionistClinicScope, fail, dateOnly, jsonRecord } from '../utils/clinicAccess.js';
import { normalizeBookingPhone } from '../services/appointmentConflictService.js';
import { indiaDateTime, timeMinutes, withAppointmentSlot, getDaySlotAvailability } from '../services/appointmentSlotService.js';
import { emitAppointmentUpdated, emitResourceUpdated } from '../services/portalRealtimeService.js';
import { createNotificationSafely } from '../services/notificationService.js';

const cleanName = value => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
function identity(name, phone) {
  const normalizedPhone = normalizeBookingPhone(phone);
  const normalizedName = cleanName(name);
  if (!normalizedName || normalizedPhone.length < 7 || normalizedPhone.length > 15) throw fail(400, 'Enter the patient name and a valid phone number');
  return { normalizedName, normalizedPhone };
}
async function matchesFollowUp(row, name, phone, clinicId) {
  const expected = identity(name, phone);
  const previous = row.walkin_id ? await WalkinAppointment.findById(row.walkin_id).lean() : row.appointment_id ? await Appointment.findById(row.appointment_id).lean() : null;
  const clinic = row.clinic_id || previous?.clinic_id;
  if (!clinic || String(clinic) !== String(clinicId)) return false;
  const patient = row.patient_id ? await User.findById(row.patient_id).select('fullName phoneNumber').lean() : null;
  const actualName = patient?.fullName || previous?.patient_name || row.patient_name;
  const actualPhone = patient?.phoneNumber || previous?.phone_number;
  return cleanName(actualName) === expected.normalizedName && normalizeBookingPhone(actualPhone) === expected.normalizedPhone;
}
async function context(req) {
  const doctorId = await doctorScope(req);
  const clinicId = await receptionistClinicScope(req);
  if (!clinicId) throw fail(403, 'Your clinic assignment is missing');
  return { doctorId, clinicId };
}

export const matchReceptionistFollowUps = handle(async (req, res) => {
  const { doctorId, clinicId } = await context(req);
  identity(req.query.name, req.query.phone);
  const rows = await FollowUp.find({ doctor_id: doctorId, status: { $in: ['pending', 'upcoming', 'due_today', 'missed'] } }).lean();
  const matches = [];
  for (const row of rows) {
    if (row.status !== 'missed' && (row.follow_up_appointment_id || row.follow_up_walkin_id)) continue;
    if (await matchesFollowUp(row, req.query.name, req.query.phone, clinicId)) matches.push({ id: String(row._id), follow_up_date: row.follow_up_date, status: row.status, reason: row.reason || '' });
  }
  res.set('Cache-Control', 'no-store');
  res.json(matches);
});

export const receptionistWalkinSlots = handle(async (req, res) => {
  const { doctorId, clinicId } = await context(req);
  const date = dateOnly(req.query.date);
  if (date < indiaDateTime().date) throw fail(400, 'Choose today or a future date');
  res.set('Cache-Control', 'no-store');
  res.json(await getDaySlotAvailability({ doctorId, clinicId, date }));
});

export const bookReceptionistWalkin = handle(async (req, res) => {
  const { doctorId, clinicId } = await context(req);
  const { name, phone, symptoms, followUpId } = req.body;
  identity(name, phone);
  if (!String(symptoms || '').trim()) throw fail(400, 'Enter the reason for the appointment');
  const date = dateOnly(req.body.date);
  const time = String(req.body.time || '');
  if (timeMinutes(time) === null) throw fail(400, 'Choose an appointment time');
  const current = indiaDateTime();
  if (date < current.date) throw fail(400, 'Choose today or a future date');
  let followUp = null;
  if (followUpId) {
    followUp = await FollowUp.findOne({ _id: followUpId, doctor_id: doctorId }).lean();
    if (!followUp || !await matchesFollowUp(followUp, name, phone, clinicId)) throw fail(403, 'Follow-up does not match this patient and clinic');
  }
  const row = await withAppointmentSlot({ doctorId, clinicId, patientId: followUp?.patient_id, date, time,
    earliestTime: date === current.date ? timeMinutes(current.time.slice(0, 5)) : null }, async slot => {
    const now = new Date();
    const appointment = new WalkinAppointment({ doctor_id: doctorId, clinic_id: clinicId, patient_id: followUp?.patient_id || undefined,
      patient_name: String(name).trim(), phone_number: String(phone).trim(), symptoms: String(symptoms).trim(), follow_up_id: followUp?._id, is_follow_up: Boolean(followUp),
      appointment_date: date, appointment_time: slot.time, token_number: slot.token, appointment_status: 'booked', queue_status: 'booked', booking_source: 'direct', createdAt: now, updatedAt: now });
    await appointment.validate();
    const visit = appointment.toObject({ depopulate: true });
    return mongoose.connection.db.mutateCollections(['follow_ups', 'walkin_appointments'], async tables => {
      if (followUp) {
        const record = tables.follow_ups.find(item => String(item._id) === String(followUp._id));
        if (!record || ['doctor_id', 'patient_id', 'appointment_id', 'walkin_id', 'clinic_id'].some(key => String(record[key] || '') !== String(followUp[key] || '')) || !['pending', 'upcoming', 'due_today', 'missed'].includes(record.status) ||
          (record.status !== 'missed' && (record.follow_up_appointment_id || record.follow_up_walkin_id))) throw fail(409, 'Follow-up was changed; check again');
        if (!Array.isArray(record.status_history)) record.status_history = [];
        record.status_history.push({ status: 'booked', at: now, previous_appointment_id: record.follow_up_appointment_id || null, previous_walkin_id: record.follow_up_walkin_id || null });
        record.follow_up_appointment_id = null; record.follow_up_walkin_id = visit._id;
        record.clinic_id = visit.clinic_id; record.status = 'booked'; record.updatedAt = now;
      }
      tables.walkin_appointments.push(visit);
      return visit;
    });
  });
  emitAppointmentUpdated(row);
  if (followUp) {
    emitResourceUpdated('followups', [doctorId, followUp.patient_id]);
    if (followUp.patient_id) await createNotificationSafely({ recipientId: followUp.patient_id, type: 'appointment', title: 'Follow-up booked', message: 'Your follow-up appointment is booked.', data: { followUpId: String(followUp._id) }, actionUrl: '/user-dashboard' });
  }
  res.status(201).json({ success: true, data: jsonRecord(row) });
});
