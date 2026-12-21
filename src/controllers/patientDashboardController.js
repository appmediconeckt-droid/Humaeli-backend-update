import Appointment from '../models/appointmentModel.js';
import WalkinAppointment from '../models/walkinAppointmentModel.js';
import User from '../models/userModel.js';
import { FollowUp } from '../models/clinicModels.js';
import { normalizeAppointmentLifecycle } from '../services/appointmentLifecycle.js';
import { getPatientWalkinAppointments } from '../services/patientWalkinAppointments.js';
import { latestPatientVitals } from '../services/patientVitalsService.js';
import { reconcileFollowUps } from '../services/followUpLifecycle.js';
import { loadPatientTokenStatus } from './tokenStatusController.js';

export const patientDashboardSources = {
  async appointments(userId) {
    const [online, walkins] = await Promise.all([
      Appointment.find({ patient: userId })
        .populate('counselor', 'fullName name profilePhoto profileImage role accountType specialization')
        .sort({ date: -1 }).lean(),
      getPatientWalkinAppointments(userId),
    ]);
    return [...online.map(row => ({ ...normalizeAppointmentLifecycle(row), appointment_type: 'online' })), ...walkins];
  },
  queue: userId => loadPatientTokenStatus(userId),
  async vitals(userId) {
    const [online, walkins] = await Promise.all([
      Appointment.find({ patient: userId }).select('patient vitals appointment_date date checked_in_at').lean(),
      WalkinAppointment.find({ patient_id: userId }).lean(),
    ]);
    const belongsToPatient = value => String(value?._id || value?.id || value || '') === String(userId);
    return latestPatientVitals(online.filter(row => belongsToPatient(row.patient)), walkins.filter(row => belongsToPatient(row.patient_id)));
  },
  async followups(userId) {
    await reconcileFollowUps({ patient_id: userId });
    return FollowUp.find({ patient_id: userId })
      .populate('doctor_id', 'fullName profilePhoto profileImage')
      .sort({ follow_up_date: -1 }).lean();
  },
  async wallet(userId) {
    const user = await User.findById(userId).select('walletBalance').lean();
    if (!user) throw new Error('User not found');
    return { balance: user.walletBalance ?? 0 };
  },
};

export const getPatientDashboard = async (req, res) => {
  const identity = req.user?._id || req.userId;
  if (!identity) return res.status(401).json({ success: false, message: 'Authentication required' });
  const userId = String(identity);
  const entries = Object.entries(patientDashboardSources);
  const results = await Promise.allSettled(entries.map(([, load]) => load(userId)));
  const data = {};
  const errors = {};
  results.forEach((result, index) => {
    const name = entries[index][0];
    if (result.status === 'fulfilled') data[name] = result.value;
    else {
      console.error(`Patient dashboard ${name} failed:`, result.reason);
      data[name] = null;
      errors[name] = 'Unable to load this section';
    }
  });
  res.set('Cache-Control', 'private, no-store');
  return res.json({ success: true, data, errors });
};
