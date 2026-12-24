import { getAppointments } from './appointmentController.js';
import { getWalkinAppointments } from './walkinAppointmentController.js';
import { getAllFollowUps } from './followupController.js';
import { getAvailabilityRanges } from './availabilityController.js';
import { getClinics } from './clinicController.js';
import { getActiveBreak } from './doctorBreakController.js';
import { actorId, doctorScope } from '../utils/clinicAccess.js';

// Reuse the existing scoped readers so the snapshot has the same data and access rules.
async function read(handler, request) {
  let status = 200, body;
  const response = {
    status(code) { status = code; return this; },
    setHeader() { return this; },
    set() { return this; },
    json(value) { body = value; return this; },
  };
  await handler(request, response);
  if (status >= 400 || body === undefined) throw Object.assign(new Error(body?.message || 'Dashboard data unavailable'), { status });
  return body;
}

export async function getDoctorDashboardSnapshot(req, res) {
  try {
    const doctorId = await doctorScope(req, actorId(req));
    const request = () => ({ user: req.user, userId: req.userId, query: { doctor_id: doctorId }, body: {} });
    const results = await Promise.allSettled([
      read(getAppointments, request()), read(getWalkinAppointments, request()),
      read(getAvailabilityRanges, request()), read(getAllFollowUps, request()),
      read(getClinics, request()), read(getActiveBreak, request()),
    ]);
    if (results[0].status === 'rejected' || results[1].status === 'rejected') throw results.find((result, index) => index < 2 && result.status === 'rejected').reason;
    const value = index => results[index].status === 'fulfilled' ? results[index].value : null;
    res.set('Cache-Control', 'no-store').json({ appointments: value(0), walkins: value(1), availability: value(2), followups: value(3), clinics: value(4), activeBreak: value(5) });
  } catch (error) {
    res.status(error.statusCode || error.status || 500).json({ message: error.statusCode ? error.message : 'Unable to load doctor dashboard' });
  }
}
