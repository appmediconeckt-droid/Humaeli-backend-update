import { FollowUp, WalkinAppointment } from '../models/clinicModels.js';
import Appointment from '../models/appointmentModel.js';
import User from '../models/userModel.js';
import { recoverAppointmentFollowUps } from '../services/appointmentFollowUpService.js';
import { handle, doctorScope, pick, fail, jsonRecord, dateOnly, todayIST } from '../utils/clinicAccess.js';
import { reconcileFollowUp, reconcileFollowUps, resolveFollowUpStatus } from '../services/followUpLifecycle.js';
import { normalizeBookingPhone } from '../services/appointmentConflictService.js';
import { emitResourceUpdated } from '../services/portalRealtimeService.js';
import mongoose from '../persistence/mongoose.js';
import { mysqlConfig } from '../persistence/mysqlDriver.js';
import { createNotificationSafely } from '../services/notificationService.js';
const scope = req => doctorScope(req, req.body?.doctor_id || req.query?.doctor_id);
const fields = ['follow_up_type', 'reason', 'notes', 'status'];
export const sameWalkinPatient = (previous, visit) => {
  const phone = normalizeBookingPhone(previous?.phone_number);
  const name = value => String(value || '').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
  return phone.length >= 7 && phone === normalizeBookingPhone(visit.phone_number) && Boolean(name(previous?.patient_name)) && name(previous.patient_name) === name(visit.patient_name);
};
function when(body) {
  const date = dateOnly(String(body.follow_up_date).slice(0, 10));
  const time = body.follow_up_time || '00:00';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw fail(400, 'Invalid follow_up_time');
  return new Date(date + 'T' + time + ':00+05:30');
}
async function validatePatient(doctor_id, patient_id, appointment_id) {
  if (!patient_id || !await User.exists({ _id: patient_id, role: 'user' })) throw fail(404, 'Patient not found');
  const filter = { patient: patient_id, counselor: doctor_id, ...(appointment_id ? { _id: appointment_id } : {}) };
  if (appointment_id) {
    if (!await Appointment.exists(filter)) throw fail(403, 'Appointment does not belong to this patient and doctor');
  } else if (!await Appointment.exists(filter) && !await WalkinAppointment.exists({ doctor_id, patient_id })) {
    throw fail(403, 'Patient is not linked to this doctor');
  }
}
export const createFollowUp = handle(async (req, res) => {
  const doctor_id = await scope(req);
  let walkin;
  if (req.body.walkin_id) {
    walkin = await WalkinAppointment.findOne({ _id: req.body.walkin_id, doctor_id }).lean();
    if (!walkin) throw fail(404, 'Walk-in patient not found');
  } else await validatePatient(doctor_id, req.body.patient_id, req.body.appointment_id);
  const previousOnline = !walkin && req.body.appointment_id ? await Appointment.findById(req.body.appointment_id).lean() : null;
  const visitDate = when(req.body);
  const row = await FollowUp.create({ ...pick(req.body, fields.filter(field => field !== 'status')), doctor_id,
    patient_id: walkin ? walkin.patient_id || undefined : req.body.patient_id,
    patient_name: walkin?.patient_name, walkin_id: walkin?._id,
    appointment_id: walkin ? undefined : req.body.appointment_id || undefined, clinic_id: walkin?.clinic_id || previousOnline?.clinic_id, original_follow_up_date: visitDate, follow_up_date: visitDate, status: resolveFollowUpStatus({ status: 'pending', follow_up_date: visitDate }), follow_up_type: req.body.type || req.body.follow_up_type });
  emitResourceUpdated('followups', [doctor_id, row.patient_id]);
  if (row.patient_id) await createNotificationSafely({ recipientId: row.patient_id, type: 'appointment', title: 'Follow-up scheduled', message: 'Your doctor scheduled a follow-up.', data: { followUpId: String(row._id) }, actionUrl: '/user-dashboard' });
  res.status(201).json({ success: true, message: 'Follow-up created successfully', id: String(row._id), data: jsonRecord(row) });
});
const list = today => handle(async (req, res) => {
  const filter = { doctor_id: await scope(req) };
  await recoverAppointmentFollowUps(filter.doctor_id);
  await reconcileFollowUps(filter);
  if (today) {
    const start = new Date(todayIST() + 'T00:00:00+05:30');
    filter.follow_up_date = { $gte: start, $lt: new Date(start.getTime() + 86400000) };
  }
  const rows = await FollowUp.find(filter).populate('patient_id', 'fullName age gender phoneNumber').populate('doctor_id', 'fullName').sort({ follow_up_date: -1 }).lean();
  const enriched = await Promise.all(rows.map(async r => {
    const previous = r.walkin_id ? await WalkinAppointment.findById(r.walkin_id).lean() : r.appointment_id ? await Appointment.findById(r.appointment_id).lean() : null;
    return { ...jsonRecord(r), previous_visit_date: previous?.appointment_date || previous?.date || null, patient: r.patient_id, doctor: r.doctor_id,
    patient_id: r.patient_id?._id || r.patient_id, doctor_id: r.doctor_id?._id || r.doctor_id,
    patient_name: r.patient_id?.fullName || r.patient_name, doctor_name: r.doctor_id?.fullName };
  }));
  res.json(enriched);
});
export const getAllFollowUps = list(false);
export const getTodayFollowUps = list(true);
export const getFollowUpById = handle(async (req, res) => {
  const row = await FollowUp.findOne({ _id: req.params.id, doctor_id: await scope(req) }).lean();
  if (!row) throw fail(404, 'Follow-up not found');
  res.json(jsonRecord(row));
});
export const getMyFollowUps = handle(async (req, res) => {
  const patient_id = req.user?._id || req.userId;
  await reconcileFollowUps({ patient_id });
  const rows = await FollowUp.find({ patient_id }).populate('doctor_id', 'fullName specialization experience languages profilePhoto profileImage consultationFee').populate('clinic_id', 'clinic_name location').sort({ follow_up_date: -1 }).lean();
  const data = await Promise.all(rows.map(async row => {
    if (row.clinic_id) return jsonRecord(row);
    const previous = row.walkin_id ? await WalkinAppointment.findById(row.walkin_id).lean() : row.appointment_id ? await Appointment.findById(row.appointment_id).lean() : null;
    return jsonRecord({ ...row, clinic_id: previous?.clinic_id || null });
  }));
  res.json(data);
});
export const getAppointmentCandidates = handle(async (req, res) => {
  const doctor_id = await doctorScope(req);
  const user = req.clinicAccessUser;
  const walkin = req.query.source === 'walkin';
  if (!['online', 'walkin'].includes(req.query.source)) throw fail(400, 'Appointment source is required');
  const visit = await (walkin ? WalkinAppointment : Appointment).findById(req.params.appointmentId).lean();
  if (!visit || String(walkin ? visit.doctor_id : visit.counselor) !== String(doctor_id)) throw fail(404, 'Appointment not found');
  if (['receptionist', 'nurse', 'assistant'].includes(user.role) && String(user.clinic_id || '') !== String(visit.clinic_id || '')) throw fail(403, 'Clinic does not match your assignment');
  const patientId = walkin ? visit.patient_id : visit.patient;
  const filter = { doctor_id, status: { $in: ['pending', 'upcoming', 'due_today', 'missed'] } };
  if (patientId) filter.patient_id = patientId;
  else if (walkin) filter.patient_id = null;
  else return res.json([]);
  const rows = await FollowUp.find(filter).sort({ follow_up_date: -1 }).lean();
  const matching = [];
  for (const row of rows) {
    if ((row.status !== 'missed' && (row.follow_up_appointment_id || row.follow_up_walkin_id)) || String(row.appointment_id || '') === String(visit._id) || String(row.walkin_id || '') === String(visit._id)) continue;
    const previous = row.walkin_id ? await WalkinAppointment.findById(row.walkin_id).lean() : row.appointment_id ? await Appointment.findById(row.appointment_id).lean() : null;
    const clinic = row.clinic_id || previous?.clinic_id;
    if (!clinic || !visit.clinic_id || String(clinic) !== String(visit.clinic_id)) continue;
    if (!patientId && !sameWalkinPatient(previous, visit)) continue;
    matching.push({ id: String(row._id), follow_up_date: row.follow_up_date, status: row.status, reason: row.reason || '' });
  }
  res.json(matching);
});

export const linkFollowUpAppointment = handle(async (req, res) => {
  const user = await User.findById(req.user?._id || req.userId).select('role assignedDoctor isActive clinic_id').lean();
  if (!user?.isActive) throw fail(401, 'Active account required');
  const source = req.body.source;
  if (!['online', 'walkin'].includes(source) || !mongoose.isObjectIdOrHexString(String(req.body.appointment_id || ''))) throw fail(400, 'Valid appointment ID and source are required');
  const mysql = await import('mysql2/promise');
  const { connectionLimit, ...config } = mysqlConfig();
  const connection = await mysql.default.createConnection(config);
  const lock = 'followup-link:' + String(req.body.appointment_id);
  let acquired = false;
  try {
    const [locks] = await connection.execute('SELECT GET_LOCK(?, 15) AS acquired', [lock]);
    acquired = Number(locks[0]?.acquired) === 1;
    if (!acquired) throw fail(503, 'Appointment is busy; try again');
    const row = await FollowUp.findById(req.params.id).lean();
    if (!row) throw fail(404, 'Follow-up not found');
    const walkin = source === 'walkin';
    const visit = await (walkin ? WalkinAppointment : Appointment).findById(req.body.appointment_id).lean();
    if (!visit || String(walkin ? visit.doctor_id : visit.counselor) !== String(row.doctor_id)) throw fail(404, 'Appointment not found');
    const visitStatus = String(walkin ? visit.appointment_status : visit.status || '').toLowerCase().replace(/-/g, '_');
    if (['cancelled', 'canceled', 'rejected', 'completed', 'awaiting_payment', 'no_show'].includes(visitStatus)) throw fail(409, 'Only an active appointment can be linked');
    const actorId = String(user._id);
    if (user.role === 'user') {
      if (!row.patient_id || String(row.patient_id) !== actorId) throw fail(403, 'Access denied');
    } else {
      const owner = await doctorScope(req, String(row.doctor_id));
      if (String(owner) !== String(row.doctor_id)) throw fail(403, 'Access denied');
      if (['receptionist', 'nurse', 'assistant'].includes(user.role) && String(user.clinic_id || '') !== String(visit.clinic_id || '')) throw fail(403, 'Clinic does not match your assignment');
    }
    const patientId = walkin ? visit.patient_id : visit.patient;
    let patientMatches = row.patient_id && patientId && String(row.patient_id) === String(patientId);
    if (!patientMatches && !row.patient_id && walkin && row.walkin_id && user.role !== 'user') {
      const previous = await WalkinAppointment.findById(row.walkin_id).lean();
      patientMatches = sameWalkinPatient(previous, visit);
    }
    if (!patientMatches) throw fail(403, 'Patient does not match follow-up');
    let clinicId = row.clinic_id;
    if (!clinicId && row.walkin_id) clinicId = (await WalkinAppointment.findById(row.walkin_id).lean())?.clinic_id;
    if (!clinicId && row.appointment_id) clinicId = (await Appointment.findById(row.appointment_id).lean())?.clinic_id;
    if (!clinicId || !visit.clinic_id || String(clinicId) !== String(visit.clinic_id)) throw fail(403, 'Clinic does not match follow-up');
    if (String(row.appointment_id || '') === String(visit._id) || String(row.walkin_id || '') === String(visit._id)) throw fail(400, 'Previous appointment cannot be the follow-up visit');
    if (user.role === 'user' && row.status === 'missed') throw fail(409, 'Missed follow-ups must be rescheduled by your clinic');
    if (!['pending', 'upcoming', 'due_today', 'missed'].includes(row.status) || (row.status !== 'missed' && (row.follow_up_appointment_id || row.follow_up_walkin_id))) throw fail(409, 'Follow-up is already linked or closed');
    const field = walkin ? 'follow_up_walkin_id' : 'follow_up_appointment_id';
    const table = walkin ? 'walkin_appointments' : 'appointments';
    const changed = await mongoose.connection.db.mutateCollections([table, 'follow_ups'], async tables => {
      const freshVisit = tables[table].find(item => String(item._id) === String(visit._id));
      const fresh = tables.follow_ups.find(item => String(item._id) === String(row._id));
      const state = String((walkin ? freshVisit?.appointment_status : freshVisit?.status) || '').toLowerCase().replace(/-/g, '_');
      if (!freshVisit || ['cancelled', 'canceled', 'rejected', 'completed', 'awaiting_payment', 'no_show'].includes(state) ||
        String(freshVisit.clinic_id || '') !== String(visit.clinic_id || '') ||
        String((walkin ? freshVisit.doctor_id : freshVisit.counselor) || '') !== String(row.doctor_id) ||
        String((walkin ? freshVisit.patient_id : freshVisit.patient) || '') !== String(patientId || '')) throw fail(409, 'Appointment changed; refresh and try again');
      if (!fresh || ['doctor_id', 'patient_id', 'appointment_id', 'walkin_id', 'clinic_id', 'status', 'follow_up_appointment_id', 'follow_up_walkin_id'].some(key => String(fresh[key] || '') !== String(row[key] || ''))) throw fail(409, 'Follow-up changed; refresh and try again');
      if (tables.follow_ups.some(item => String(item._id) !== String(row._id) && String(item[field] || '') === String(visit._id))) throw fail(409, 'Appointment is already linked to another follow-up');
      if (!Array.isArray(fresh.status_history)) fresh.status_history = [];
      fresh.status_history.push({ status: 'booked', at: new Date(), previous_appointment_id: fresh.follow_up_appointment_id || null, previous_walkin_id: fresh.follow_up_walkin_id || null });
      fresh.follow_up_appointment_id = walkin ? null : visit._id; fresh.follow_up_walkin_id = walkin ? visit._id : null;
      fresh.clinic_id = clinicId; fresh.status = 'booked'; fresh.updatedAt = new Date();
      freshVisit.follow_up_id = fresh._id; freshVisit.is_follow_up = true; freshVisit.updatedAt = new Date();
      return fresh;
    });
    const updated = await reconcileFollowUp(changed);
    emitResourceUpdated('followups', [row.doctor_id, row.patient_id]);
    if (row.patient_id) await createNotificationSafely({ recipientId: row.patient_id, type: 'appointment', title: 'Follow-up booked', message: 'Your follow-up appointment is booked.', data: { followUpId: String(row._id), status: updated.status }, actionUrl: '/user-dashboard' });
    res.json({ success: true, data: jsonRecord(updated) });
  } finally {
    try { if (acquired) await connection.execute('SELECT RELEASE_LOCK(?)', [lock]); } finally { await connection.end(); }
  }
});
export const updateFollowUp = handle(async (req, res) => {
  const doctor_id = await scope(req);
  const existing = await FollowUp.findOne({ _id: req.params.id, doctor_id }).lean();
  if (!existing) throw fail(404, 'Follow-up not found');
  if (['completed', 'cancelled'].includes(existing.status)) throw fail(409, 'Closed follow-ups cannot be changed');
  const data = pick(req.body, fields.filter(field => field !== 'status'));
  const update = { $set: data };
  if (req.body.follow_up_date) {
    const next = when(req.body);
    if (next.getTime() !== new Date(existing.follow_up_date).getTime()) {
      if ((existing.follow_up_appointment_id || existing.follow_up_walkin_id) && existing.status !== 'missed') throw fail(409, 'Reschedule the linked appointment first');
      if (existing.status === 'missed') { data.follow_up_appointment_id = null; data.follow_up_walkin_id = null; }
      data.follow_up_date = next;
      data.status = 'upcoming';
      update.$push = { reschedule_history: { from: existing.follow_up_date, to: next, at: new Date(), previous_appointment_id: existing.follow_up_appointment_id || null, previous_walkin_id: existing.follow_up_walkin_id || null } };
    }
  }
  const row = await FollowUp.findOneAndUpdate({ _id: req.params.id, doctor_id, status: existing.status }, update, { returnDocument: 'after', runValidators: true });
  if (!row) throw fail(409, 'Follow-up changed; refresh and try again');
  await reconcileFollowUp(row.toObject());
  emitResourceUpdated('followups', [row.doctor_id, row.patient_id]);
  if (update.$push && row.patient_id) await createNotificationSafely({ recipientId: row.patient_id, type: 'appointment', title: 'Follow-up rescheduled', message: 'Your follow-up date has changed.', data: { followUpId: String(row._id) }, actionUrl: '/user-dashboard' });
  res.json({ success: true, message: 'Follow-up updated successfully', data: jsonRecord(row) });
});
export const cancelFollowUp = handle(async (req, res) => {
  const doctor_id = await scope(req);
  const row = await FollowUp.findOneAndUpdate({ _id: req.params.id, doctor_id, status: { $in: ['pending', 'upcoming', 'due_today', 'missed'] }, follow_up_appointment_id: null, follow_up_walkin_id: null }, { $set: { status: 'cancelled' }, $push: { status_history: { status: 'cancelled', at: new Date() } } }, { returnDocument: 'after' });
  if (!row) throw fail(409, 'Follow-up is not available to cancel');
  emitResourceUpdated('followups', [row.doctor_id, row.patient_id]);
  res.json({ success: true, data: jsonRecord(row) });
});
export const deleteFollowUp = handle(async (req, res) => {
  const row = await FollowUp.findOneAndDelete({ _id: req.params.id, doctor_id: await scope(req) });
  if (!row) throw fail(404, 'Follow-up not found');
  res.json({ success: true, message: 'Follow-up deleted successfully' });
});
