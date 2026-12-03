import Appointment from '../models/appointmentModel.js';
import { FollowUp, WalkinAppointment } from '../models/clinicModels.js';
import { emitResourceUpdated } from './portalRealtimeService.js';
import { createNotificationSafely } from './notificationService.js';

const dateKey = value => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date) : '';
};
const normalized = value => String(value || '').toLowerCase().replace(/[\s-]+/g, '_');
const isCancelledVisit = visit => ['cancelled', 'canceled', 'rejected'].includes(normalized(visit?.appointment_status || visit?.status)) || ['cancelled', 'canceled'].includes(normalized(visit?.queue_status));

async function findSameDayFollowUpAppointment(row) {
  const day = dateKey(row.follow_up_date);
  if (!day || !row.patient_id || !row.doctor_id || !row.clinic_id) return null;
  const filter = { patient: row.patient_id, counselor: row.doctor_id, clinic_id: row.clinic_id, appointment_date: day };
  if (row.appointment_id) filter._id = { $ne: row.appointment_id };
  const appointment = await Appointment.findOne(filter, null, { includePaymentDrafts: true }).sort({ date: -1 }).lean();
  return appointment && !isCancelledVisit(appointment) ? appointment : null;
}

export function resolveFollowUpStatus(row, visit, today = dateKey(new Date())) {
  if (['completed', 'cancelled'].includes(row.status)) return row.status;
  const status = normalized(visit?.appointment_status || visit?.status);
  const queue = normalized(visit?.queue_status);
  if (visit && !['cancelled', 'canceled', 'rejected'].includes(status) && !['cancelled', 'canceled'].includes(queue)) {
    if (status === 'completed' || queue === 'completed') return 'completed';
    if (status === 'in_progress' || queue === 'in_progress' || visit.consultation_started_at) return 'in_progress';
    if (visit.checked_in_at || ['waiting', 'called'].includes(queue)) return 'arrived';
    const visitDay = visit.appointment_date || dateKey(visit.date);
    if (visitDay && visitDay < today) return 'missed';
    return 'booked';
  }
  const day = dateKey(row.follow_up_date);
  if (!day) return row.status;
  return day < today ? 'missed' : day === today ? 'due_today' : 'upcoming';
}

export async function reconcileFollowUp(row, today) {
  const walkin = row.follow_up_walkin_id;
  const id = walkin || row.follow_up_appointment_id;
  let visit = id ? await (walkin ? WalkinAppointment.findById(id) : Appointment.findById(id, null, { includePaymentDrafts: true })).lean() : null;
  let recoveredOnlineLink = null;
  let recoveredWalkinLink = null;
  let sameDayAppointment = null;
  // Repair follow-ups created before the reverse appointment link was persisted.
  if (!id) {
    recoveredOnlineLink = await Appointment.findOne({ follow_up_id: row._id }, null, { includePaymentDrafts: true }).lean();
    recoveredWalkinLink = recoveredOnlineLink ? null : await WalkinAppointment.findOne({ follow_up_id: row._id }).lean();
    sameDayAppointment = recoveredOnlineLink || recoveredWalkinLink ? null : await findSameDayFollowUpAppointment(row);
    visit = recoveredOnlineLink || recoveredWalkinLink || sameDayAppointment;
  }
  if (id && !visit) return row;
  const status = resolveFollowUpStatus(row, visit, today);
  const cancelled = visit && (['cancelled', 'canceled', 'rejected'].includes(normalized(visit.appointment_status || visit.status)) || ['cancelled', 'canceled'].includes(normalized(visit.queue_status)));
  if (status === row.status && !cancelled && !recoveredOnlineLink && !recoveredWalkinLink && !sameDayAppointment) return row;
  const now = new Date();
  const changes = { status };
  if (recoveredOnlineLink) changes.follow_up_appointment_id = recoveredOnlineLink._id;
  if (recoveredWalkinLink) changes.follow_up_walkin_id = recoveredWalkinLink._id;
  if (sameDayAppointment) changes.follow_up_appointment_id = sameDayAppointment._id;
  if (cancelled) { changes.follow_up_appointment_id = null; changes.follow_up_walkin_id = null; }
  if (status === 'completed') { changes.completed_at = now; changes.actual_visit_date = visit?.consultation_ended_at || now; }
  if (status === 'missed') changes.missed_at = now;
  const updated = await FollowUp.findOneAndUpdate({ _id: row._id, status: row.status, updatedAt: row.updatedAt, follow_up_appointment_id: row.follow_up_appointment_id || null, follow_up_walkin_id: row.follow_up_walkin_id || null }, { $set: changes, $push: { status_history: { status, at: now } } }, { returnDocument: 'after' });
  if (updated && sameDayAppointment) await Appointment.updateOne({ _id: sameDayAppointment._id, follow_up_id: { $in: [null] } }, { $set: { follow_up_id: updated._id, is_follow_up: true } });
  if (updated) emitResourceUpdated('followups', [row.doctor_id, row.patient_id]);
  const messages = { upcoming: ['Follow-up scheduled', 'Your follow-up is scheduled.'], due_today: ['Follow-up due today', 'Your follow-up is due today.'], booked: ['Follow-up booked', 'Your follow-up appointment is booked.'], missed: ['Follow-up missed', 'Please contact your clinic to reschedule your follow-up.'], completed: ['Follow-up completed', 'Your follow-up consultation is complete.'] };
  if (updated && row.patient_id && messages[status]) await createNotificationSafely({ recipientId: row.patient_id, type: 'appointment', title: messages[status][0], message: messages[status][1], data: { followUpId: String(row._id), status }, actionUrl: '/user-dashboard' });
  return updated || row;
}

export async function reconcileFollowUps(filter = {}) {
  const rows = await FollowUp.find({ ...filter, status: { $in: ['pending', 'upcoming', 'due_today', 'booked', 'arrived', 'in_progress', 'missed'] } }).lean();
  for (const row of rows) {
    try {
    const current = await reconcileFollowUp(row);
    const today = dateKey(new Date());
    const tomorrow = new Date(`${today}T00:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const day = dateKey(current.follow_up_date);
    if (current.patient_id && ['pending', 'upcoming'].includes(current.status) && day === tomorrow.toISOString().slice(0, 10) && current.reminder_for !== day) {
      const claimed = await FollowUp.findOneAndUpdate({ _id: current._id, status: current.status, reminder_for: { $ne: day } }, { $set: { reminder_for: day } }, { returnDocument: 'after' });
      if (claimed) await createNotificationSafely({ recipientId: current.patient_id, type: 'appointment', title: 'Follow-up tomorrow', message: 'Your follow-up is scheduled for tomorrow.', data: { followUpId: String(current._id) }, actionUrl: '/user-dashboard' });
    }
    } catch (error) { console.error('Follow-up reconciliation failed for record:', String(row._id), error.message); }
  }
}
