import mongoose from '../persistence/mongoose.js';
import Appointment from '../models/appointmentModel.js';
import { FollowUp, WalkinAppointment } from '../models/clinicModels.js';
import { fail } from '../utils/clinicAccess.js';
import { emitResourceUpdated } from './portalRealtimeService.js';
import { createNotificationSafely } from './notificationService.js';

const id = value => String(value || '');
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Reserve the chosen follow-up and create the appointment in one MySQL commit.
export async function createLinkedOnlineAppointment(values, followUpId) {
  if (!mongoose.isObjectIdOrHexString(String(followUpId))) throw fail(400, 'Invalid follow-up');
  const follow = await FollowUp.findById(followUpId).lean();
  if (!follow) throw fail(404, 'Follow-up not found');
  let clinic = follow.clinic_id;
  if (!clinic && follow.walkin_id) clinic = (await WalkinAppointment.findById(follow.walkin_id).lean())?.clinic_id;
  if (!clinic && follow.appointment_id) clinic = (await Appointment.findById(follow.appointment_id).lean())?.clinic_id;
  if (!clinic || id(clinic) !== id(values.clinic_id) || id(follow.patient_id) !== id(values.patient) || id(follow.doctor_id) !== id(values.counselor)) throw fail(403, 'Follow-up does not match the patient, doctor and clinic');
  const now = new Date();
  const document = new Appointment({ ...values, follow_up_id: follow._id, is_follow_up: true, createdAt: now, updatedAt: now });
  await document.validate();
  const visit = document.toObject({ depopulate: true });
  await mongoose.connection.db.mutateCollections(['appointments', 'follow_ups'], async tables => {
    const row = tables.follow_ups.find(item => id(item._id) === id(follow._id));
    if (!row || ['doctor_id', 'patient_id', 'appointment_id', 'walkin_id', 'clinic_id'].some(key => id(row[key]) !== id(follow[key])) ||
      !['pending', 'upcoming', 'due_today', 'missed'].includes(row.status) ||
      (row.status !== 'missed' && (row.follow_up_appointment_id || row.follow_up_walkin_id))) throw fail(409, 'Follow-up changed; refresh and choose it again');
    if (!Array.isArray(row.status_history)) row.status_history = [];
    row.status_history.push({ status: 'booked', at: now, previous_appointment_id: row.follow_up_appointment_id || null, previous_walkin_id: row.follow_up_walkin_id || null });
    row.follow_up_appointment_id = visit._id; row.follow_up_walkin_id = null;
    row.clinic_id = clinic; row.status = 'booked'; row.updatedAt = now;
    tables.appointments.push(visit);
  });
  emitResourceUpdated('followups', [values.counselor, values.patient]);
  if (values.status !== 'awaiting_payment') await createNotificationSafely({ recipientId: values.patient, type: 'appointment', title: 'Follow-up booked', message: 'Your follow-up appointment is booked.', data: { followUpId: String(follow._id), status: 'booked' }, actionUrl: '/user-dashboard' });
  return document;
}

// A released payment draft may be retried or receive a delayed gateway result.
// Reclaim its follow-up under the same transaction as its appointment slot.
export async function reclaimLinkedPaymentDraft(draft) {
  const now = new Date();
  await mongoose.connection.db.mutateCollections(['appointments', 'follow_ups'], async tables => {
    const visit = tables.appointments.find(item => id(item._id) === id(draft._id));
    const row = tables.follow_ups.find(item => id(item._id) === id(draft.follow_up_id));
    if (!visit || visit.status !== 'awaiting_payment' || id(visit.patient) !== id(draft.patient)) throw fail(409, 'Payment draft is no longer available');
    if (!row || id(row.patient_id) !== id(visit.patient) || id(row.doctor_id) !== id(visit.counselor) || id(row.clinic_id) !== id(visit.clinic_id)) throw fail(409, 'Follow-up is no longer available');
    const alreadyLinked = id(row.follow_up_appointment_id) === id(visit._id);
    if (!alreadyLinked && (!['pending', 'upcoming', 'due_today', 'missed'].includes(row.status) ||
      (row.status !== 'missed' && (row.follow_up_appointment_id || row.follow_up_walkin_id)))) throw fail(409, 'Follow-up has been booked elsewhere. Contact the clinic before retrying payment.');
    if (!alreadyLinked) {
      if (!Array.isArray(row.status_history)) row.status_history = [];
      row.status_history.push({ status: 'booked', at: now, previous_appointment_id: row.follow_up_appointment_id || null, previous_walkin_id: row.follow_up_walkin_id || null });
      row.follow_up_appointment_id = visit._id; row.follow_up_walkin_id = null; row.status = 'booked'; row.updatedAt = now;
    }
    visit.queue_status = 'awaiting_payment'; visit.slot_key = `${visit.counselor}:${new Date(visit.date).toISOString()}`; visit.updatedAt = now;
  });
  emitResourceUpdated('followups', [draft.counselor, draft.patient]);
}

// Save a completed visit and its already-linked follow-up together. Merge only
// changed top-level fields and reject concurrent edits instead of overwriting.
export async function saveCompletedVisit(document, original, source) {
  if (!document?.$__ || !mongoose.connection.db?.mutateCollections) return document.save();
  const walkin = source === 'walkin';
  const table = walkin ? 'walkin_appointments' : 'appointments';
  const link = walkin ? 'follow_up_walkin_id' : 'follow_up_appointment_id';
  const modified = [...new Set(document.modifiedPaths().map(path => path.split('.')[0]))];
  await document.validate();
  const next = document.toObject({ depopulate: true });
  const now = new Date();
  let linked = null;
  await mongoose.connection.db.mutateCollections([table, 'follow_ups'], async tables => {
    const current = tables[table].find(item => id(item._id) === id(document._id));
    if (!current || ['status', 'appointment_status', 'queue_status', 'updatedAt', ...modified].some(key => !same(current[key], original[key]))) throw fail(409, 'Appointment changed; refresh and try again');
    if (['PATIENT_LATE', 'NO_SHOW_24_HOURS'].includes(current.cancellation_reason)) throw fail(409, 'This appointment was cancelled');
    for (const key of modified) {
      if (next[key] === undefined) delete current[key]; else current[key] = next[key];
    }
    current.updatedAt = now;
    const rows = tables.follow_ups.filter(item => id(item[link]) === id(document._id));
    if (rows.length > 1) throw fail(409, 'Appointment has conflicting follow-up links');
    const row = rows[0];
    if (row && !['completed', 'cancelled'].includes(row.status)) {
      row.status = 'completed'; row.completed_at = now;
      row.actual_visit_date = next.consultation_ended_at || now; row.updatedAt = now;
      if (!Array.isArray(row.status_history)) row.status_history = [];
      row.status_history.push({ status: 'completed', at: now });
      linked = { id: row._id, doctor: row.doctor_id, patient: row.patient_id };
    }
  });
  document.updatedAt = now;
  if (linked) {
    emitResourceUpdated('followups', [linked.doctor, linked.patient]);
    if (linked.patient) await createNotificationSafely({ recipientId: linked.patient, type: 'appointment', title: 'Follow-up completed', message: 'Your follow-up consultation is complete.', data: { followUpId: String(linked.id), status: 'completed' }, actionUrl: '/user-dashboard' });
  }
  return document;
}
