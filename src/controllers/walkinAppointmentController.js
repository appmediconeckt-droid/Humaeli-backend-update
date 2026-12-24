import { walkinPatientId } from '../services/patientWalkinAppointments.js';
import { WalkinAppointment, FollowUp, Clinic } from '../models/clinicModels.js';
import User from '../models/userModel.js';
import { normalizeDateOfBirth } from '../services/patientDateOfBirthService.js';
import { normalizeBookingSource } from '../services/doctorAnalyticsService.js';
import { getActiveBreakDelayForAppointment, getActiveDoctorBreak, calculateBreakDelayForAppointment } from '../services/doctorBreakService.js';
import { withAppointmentBooking, bookingMinute } from '../services/appointmentConflictService.js';
import { withAppointmentSlot, indiaDateTime, timeMinutes } from '../services/appointmentSlotService.js';
import { notifyUpcomingQueuePatients, getConsultationTiming, findOtherActiveConsultation, emitQueueUpdated } from '../services/consultationTimingService.js';
import { handle, doctorScope, pick, fail, jsonRecord, bool, dateOnly } from '../utils/clinicAccess.js';
import { syncAppointmentFollowUp } from '../services/appointmentFollowUpService.js';
import { saveCompletedVisit } from '../services/followUpAtomicService.js';
import { emitAppointmentUpdated } from '../services/portalRealtimeService.js';
import { normalizeAppointmentLifecycle } from '../services/appointmentLifecycle.js';
const scope = req => doctorScope(req, req.query?.doctor_id || req.body?.doctor_id);
export const createWalkinAppointment = handle(async (req, res) => {
  const b = req.body || {};
  const doctor_id = b.doctor_id ?? b.doctorId;
  if (!await User.exists({ _id: doctor_id, role: 'doctor', isActive: true })) throw fail(404, 'Doctor not found');
  const patient_name = b.patient_name ?? b.full_name;
  const phone_number = String(b.phone_number ?? b.phone ?? b.contact_number ?? '').trim();
  if (!patient_name || !/^\+?[\d ()-]{7,20}$/.test(phone_number) || !b.symptoms) throw fail(400, 'patient_name, valid phone_number and symptoms are required');
  const dob = normalizeDateOfBirth(b.date_of_birth ?? b.dob);
  const current = indiaDateTime();
  const requestedDate = b.appointment_date ?? b.appointmentDate;
  const requestedTime = b.appointment_time ?? b.appointmentTime;
  const appointment_date = dateOnly(requestedDate ?? current.date);
  const selected_time = requestedTime === undefined ? null : bookingMinute(requestedTime);
  const nowMinutes = timeMinutes(current.time.slice(0, 5));
  const row = await withAppointmentSlot({ doctorId: doctor_id, date: appointment_date,
    time: selected_time, clinicId: b.clinic_id ?? b.clinicId,
    earliestTime: appointment_date === current.date ? nowMinutes : null }, async (slot) => {
    // Public intake never creates a verified login, overwrites an existing patient,
    // or trusts a client-supplied token. The selected availability slot owns both.
    return WalkinAppointment.create({ doctor_id, patient_id: walkinPatientId(req.user), patient_name, phone_number, symptoms: b.symptoms,
      gender: b.gender || undefined, date_of_birth: dob.provided ? dob.value : undefined,
      location: typeof b.location === 'string' ? b.location.trim().slice(0, 1000) : undefined,
      email: typeof b.email === 'string' ? b.email.trim().slice(0, 254) : undefined,
      clinic_id: slot.clinicId || undefined, appointment_date: slot.date,
      appointment_time: slot.time, token_number: slot.token,
      booking_source: normalizeBookingSource(b.booking_source ?? b.source ?? req.query?.source) });
  });
  emitAppointmentUpdated(row);
  const token_number = row.token_number;
  res.status(201).json({ success: true, message: 'Walk-in appointment created', id: String(row._id),
    doctor_id: String(doctor_id), tokenNumber: token_number, token_number, appointmentDate: appointment_date,
    appointmentTime: row.appointment_time, clinic_id: row.clinic_id || null,
    bookingSource: row.booking_source, booking_source: row.booking_source, date_of_birth: dob.value });
});
const enrich = async row => ({ ...normalizeAppointmentLifecycle(jsonRecord(row), 'walkin'), ...await getActiveBreakDelayForAppointment(row.doctor_id,
  new Date(row.appointment_date + 'T' + row.appointment_time + '+05:30')) });
export const getWalkinAppointments = handle(async (req, res) => {
  res.setHeader?.('Cache-Control', 'no-store');
  const doctor_id = await scope(req);
  const clinic_id = req.query.clinic_id;
  if (clinic_id && !await Clinic.exists({ _id: clinic_id, doctor_id })) throw fail(404, 'Clinic not found for this doctor');
  const rows = await WalkinAppointment.find({ doctor_id, ...(clinic_id ? { clinic_id } : {}), ...(req.query.date ? { appointment_date: dateOnly(req.query.date) } : {}) })
    .sort({ appointment_date: 1, appointment_time: 1, token_number: 1, createdAt: -1 })
    .lean();
  const activeBreak = rows.length ? await getActiveDoctorBreak(doctor_id) : null;
  const data = rows.map(row => ({ ...normalizeAppointmentLifecycle(jsonRecord(row), 'walkin'), ...calculateBreakDelayForAppointment(activeBreak, new Date(row.appointment_date + 'T' + row.appointment_time + '+05:30')) }));
  res.json({ success: true, data, total: rows.length });
});
export const getWalkinAppointmentById = handle(async (req, res) => {
  const row = await WalkinAppointment.findOne({ _id: req.params.id, doctor_id: await scope(req) }).lean();
  if (!row) throw fail(404, 'Walk-in appointment not found');
  res.json({ success: true, data: await enrich(row) });
});
export const updateWalkinAppointment = handle(async (req, res) => {
  const row = await WalkinAppointment.findOne({ _id: req.params.id, doctor_id: await scope(req) });
  if (!row) throw fail(404, 'Walk-in appointment not found');
  const original = row.toObject?.({ depopulate: true });
  const data = pick(req.body, ['diagnosis', 'advice', 'additional_notes', 'symptoms', 'medicine', 'medicines', 'recommended_tests', 'recommendedTests']);
  if (data.medicine !== undefined && typeof data.medicine !== 'string') throw fail(400, 'medicine must be text');
  for (const field of ['medicines', 'recommended_tests', 'recommendedTests']) {
    if (data[field] !== undefined && !Array.isArray(data[field])) throw fail(400, `${field} must be a list`);
  }
  if (req.body.status || req.body.appointment_status || req.body.queue_status === 'completed') {
    const status = String(req.body.status || req.body.appointment_status || 'completed').toLowerCase();
    data.appointment_status = status === 'in_progress' ? 'in-progress' : status === 'canceled' ? 'cancelled' : status;
    if (!['booked', 'pending', 'confirmed', 'skipped', 'in-progress', 'completed', 'cancelled', 'rejected'].includes(data.appointment_status)) throw fail(400, 'Invalid appointment status');
  }
  if (data.appointment_status === 'skipped' && (!['booked', 'pending', 'confirmed', 'skipped'].includes(row.appointment_status) || row.consultation_started_at || row.consultation_timing?.startedAt)) throw fail(409, 'Only an unstarted appointment can be moved to Next');
  if (data.appointment_status === 'in-progress') {
    if (['completed', 'cancelled', 'rejected'].includes(row.appointment_status)) throw fail(409, 'Only an active appointment can start consultation');
    const other = await findOtherActiveConsultation(row);
    if (other) throw fail(409, 'Another consultation is already in progress. Complete it before starting this patient.');
  }
  const timing = await getConsultationTiming(row, { ...req.body,
    status: data.appointment_status || req.body.status,
    appointment_status: data.appointment_status || req.body.appointment_status,
  });
  if (timing) {
    data.consultation_timing = timing;
    data.consultation_started_at = timing.startedAt ? new Date(timing.startedAt) : null;
    data.consultation_ended_at = timing.endedAt ? new Date(timing.endedAt) : null;
  }
  if (data.appointment_status === 'skipped') data.queue_status = 'skipped';
  else if (data.appointment_status === 'in-progress') data.queue_status = 'in_progress';
  else if (data.appointment_status === 'completed') data.queue_status = 'completed';
  else if (['cancelled', 'rejected'].includes(data.appointment_status)) data.queue_status = 'canceled';
  const required = req.body.follow_up_required ?? req.body.followUpRequired;
  if (required !== undefined) data.follow_up_required = bool(required);
  const date = req.body.follow_up_date ?? req.body.followUpDate;
  if (data.follow_up_required && !date) throw fail(400, 'follow_up_date is required');
  if (date) data.follow_up_date = new Date(dateOnly(date) + 'T00:00:00+05:30');
  Object.assign(row, data);
  await row.validate();
  if (['cancelled', 'canceled', 'rejected'].includes(row.appointment_status)) await row.save();
  else await withAppointmentBooking({ doctorId: row.doctor_id, patientId: row.patient_id,
    phoneNumber: row.phone_number, appointmentDate: row.appointment_date,
    appointmentTime: row.appointment_time, excludeId: row._id }, () => row.appointment_status === 'completed' ? saveCompletedVisit(row, original, 'walkin') : row.save());
  if (data.appointment_status) await notifyUpcomingQueuePatients(row);
  await emitQueueUpdated(row);
  if (data.follow_up_required || data.follow_up_date) await syncAppointmentFollowUp(row, 'walkin');
  res.json({ success: true, data: jsonRecord(row) });
});
export const deleteWalkinAppointment = handle(async (req, res) => {
  const filter = { _id: req.params.id, doctor_id: await scope(req) };
  if (await FollowUp.exists({ walkin_id: req.params.id })) throw fail(409, 'Remove the linked follow-up before deleting');
  const row = await WalkinAppointment.findOneAndDelete(filter);
  if (!row) throw fail(404, 'Walk-in appointment not found');
  emitAppointmentUpdated(row);
  res.json({ success: true, message: 'Walk-in appointment deleted' });
});
