import { emitAvailabilityUpdated } from "../services/portalRealtimeService.js";
import { Clinic, Availability, UnavailableDate } from '../models/clinicModels.js';
import LegacyDateRange from '../models/dateRangeModel.js';
import LegacyUnavailableDate from '../models/unavailableDateModel.js';
import LegacyClinic from '../models/clinicModel.js';
import Appointment from '../models/appointmentModel.js';
import WalkinAppointment from '../models/walkinAppointmentModel.js';
import User from '../models/userModel.js';
import mongoose from '../persistence/mongoose.js';
import { buildDaySlots, indiaDateTime } from '../services/appointmentSlotService.js';
import { doctorScope, handle, fail, jsonRecord, dateOnly, bool, todayIST } from '../utils/clinicAccess.js';
const format = row => ({ ...jsonRecord(row), date: row.availability_date || null,
  recurrence: row.availability_date ? 'date' : 'weekly',
  time_period: Number(row.start_time.slice(0, 2)) < 12 ? 'morning' : Number(row.start_time.slice(0, 2)) < 17 ? 'afternoon' : 'evening' });
const scope = req => doctorScope(req, req.body?.doctor_id || req.query?.doctor_id);
const activeStatus = value => !['canceled', 'cancelled', 'rejected', 'reject'].includes(String(value || '').toLowerCase());
const appointmentIdValue = value => {
  const text = String(value || '').trim();
  if (!mongoose.isObjectIdOrHexString(text)) return text;
  return { $in: [text, new mongoose.Types.ObjectId(text)] };
};
const clinicId = value => {
  if (typeof value !== 'string' || !mongoose.isObjectIdOrHexString(value.trim())) {
    throw Object.assign(fail(400, 'clinic_id must be the clinic id returned by GET /api/clinics. Do not send a list position or numeric ID such as 1.'),
      { code: 'INVALID_CLINIC_ID', field: 'clinic_id' });
  }
  return value.trim();
};
const bookedSlotsFor = async (doctorId, clinicId) => {
  const today = todayIST();
  const onlineFilter = {
    appointment_date: { $gte: today },
    appointment_time: { $nin: [null, ''] },
  };
  onlineFilter.counselor = appointmentIdValue(doctorId);
  const walkinFilter = {
    doctor_id: doctorId,
    appointment_date: { $gte: today },
    appointment_time: { $nin: [null, ''] },
  };
  if (clinicId && clinicId !== 'all') {
    onlineFilter.clinic_id = appointmentIdValue(clinicId);
    walkinFilter.clinic_id = clinicId;
  }

  const [online, walkins] = await Promise.all([
    Appointment.collection.find(onlineFilter).project({ appointment_date: 1, appointment_time: 1, clinic_id: 1, status: 1, queue_status: 1, priority: 1 }).toArray(),
    WalkinAppointment.find(walkinFilter).select('appointment_date appointment_time clinic_id appointment_status priority').lean(),
  ]);

  return [
    ...online
      .filter(row => activeStatus(row.status) && !(row.status === 'awaiting_payment' && row.queue_status === 'canceled') && !(String(row.priority || '').toLowerCase() === 'emergency' && !row.appointment_time))
      .map(row => ({ date: String(row.appointment_date || '').slice(0, 10), time: String(row.appointment_time || '').slice(0, 5), clinic_id: row.clinic_id ? String(row.clinic_id) : '', source: 'appointment' })),
    ...walkins
      .filter(row => activeStatus(row.appointment_status))
      .map(row => ({ date: String(row.appointment_date || '').slice(0, 10), time: String(row.appointment_time || '').slice(0, 5), clinic_id: row.clinic_id ? String(row.clinic_id) : '', source: 'walkin' })),
  ].filter(slot => slot.date && slot.time);
};
async function payload(req) {
  const b = req.body;
  const clinic = await Clinic.findById(clinicId(b.clinic_id));
  if (!clinic) throw fail(404, 'Clinic not found');
  const doctor_id = await doctorScope(req, clinic.doctor_id);
  const date = b.date ? dateOnly(b.date) : null;
  if (date && date < todayIST()) throw fail(400, 'Cannot add past time slots');
  const weekday = date ? new Date(date + 'T00:00:00Z').getUTCDay() : Number(b.weekday);
  if ((b.weekday === undefined && !date) || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw fail(400, 'date or weekday (0-6) is required');
  const time = value => {
    if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(String(value))) throw fail(400, 'Time must be HH:mm');
    return value.slice(0, 5);
  };
  const start_time = time(b.start_time), end_time = time(b.end_time);
  const slot_duration = Number(b.slot_duration ?? 15);
  if (start_time >= end_time || !Number.isInteger(slot_duration) || slot_duration < 1 || slot_duration > 1440) throw fail(400, 'Invalid time range or slot duration');
  const proposed = { doctor_id, clinic_id: clinic._id, availability_date: date, weekday, start_time, end_time, slot_duration, is_unavailable: bool(b.is_unavailable) };
  if (!proposed.is_unavailable) {
    const [mongoRanges, legacyRanges] = await Promise.all([
      Availability.find({ doctor_id, is_unavailable: false }).lean(),
      LegacyDateRange.find({ doctor_id, is_unavailable: false }),
    ]);
    const start = Number(start_time.slice(0, 2)) * 60 + Number(start_time.slice(3, 5));
    const end = Number(end_time.slice(0, 2)) * 60 + Number(end_time.slice(3, 5));
    const editedId = String(req.params?.id || '');
    const overlaps = [...mongoRanges, ...legacyRanges].some(existing => {
      if (editedId && String(existing._id || existing.id) === editedId) return false;
      const existingClinicId = String(existing.clinic_id?._id || existing.clinic_id?.id || existing.clinic_id || '');
      if (existingClinicId === String(clinic._id)) return false;
      const existingStart = String(existing.start_time || '').slice(0, 5);
      const existingEnd = String(existing.end_time || '').slice(0, 5);
      if (!/^\d{2}:\d{2}$/.test(existingStart) || !/^\d{2}:\d{2}$/.test(existingEnd)) return false;
      const existingStartMinutes = Number(existingStart.slice(0, 2)) * 60 + Number(existingStart.slice(3, 5));
      const existingEndMinutes = Number(existingEnd.slice(0, 2)) * 60 + Number(existingEnd.slice(3, 5));
      const existingDate = existing.availability_date || existing.date || null;
      const existingWeekday = Number(existing.weekday);
      const appliesOnTarget = date
        ? (existingDate ? dateOnly(existingDate) === date : existingWeekday === weekday)
        : (existingDate
          ? new Date(`${dateOnly(existingDate)}T00:00:00Z`).getUTCDay() === weekday
          : existingWeekday === weekday);
      return appliesOnTarget && start < existingEndMinutes && existingStartMinutes < end;
    });
    if (overlaps) throw fail(409, 'This doctor already has an overlapping slot at another clinic. Choose a different time.');
  }
  return proposed;
}
const read = availableOnly => handle(async (req, res) => {
  const clinic_id = req.query.clinic_id !== undefined ? clinicId(req.query.clinic_id) : undefined;
  let doctor_id;
  if (availableOnly && req.query.doctor_id) {
    doctor_id = req.query.doctor_id;
    if (!await User.exists({ _id: doctor_id, role: 'doctor', isActive: true })) throw fail(404, 'Doctor not found');
  } else {
    if (!req.user) throw fail(400, 'doctor_id is required');
    doctor_id = await scope(req);
  }
  if (clinic_id && !await Clinic.exists({ _id: clinic_id, doctor_id })) throw fail(404, 'Clinic not found for this doctor');
  const [rows, excluded, bookedSlots] = await Promise.all([
    Availability.find({ doctor_id, ...(clinic_id ? { clinic_id } : {}), ...(availableOnly ? { is_unavailable: false } : {}) }).sort({ weekday: 1, start_time: 1 }).lean(),
    UnavailableDate.find({ doctor_id }).lean(),
    bookedSlotsFor(doctor_id, clinic_id),
  ]);
  res.json({ success: true, [availableOnly ? 'availableRanges' : 'existingRanges']: rows.map(format), unavailableDates: excluded.map(r => r.unavailable_date), bookedSlots });
});

const legacyUnavailableDatesFor = async (doctorId, clinicId, existingRanges = null) => {
  const filter = { doctor_id: doctorId, is_unavailable: true };
  if (clinicId && clinicId !== 'all') filter.clinic_id = String(clinicId);
  const [globalDates, clinicDates] = await Promise.all([
    LegacyUnavailableDate.find({ doctor_id: doctorId }),
    existingRanges
      ? existingRanges.filter(range => range.is_unavailable === true || Number(range.is_unavailable) === 1)
      : LegacyDateRange.find(filter),
  ]);
  return [
    ...globalDates.map(record => ({ date: record.unavailable_date, scope: 'all' })),
    ...clinicDates.map(record => ({ date: record.availability_date, clinic_id: record.clinic_id })),
  ];
};

export const getAvailableRanges = async (req, res) => {
  try {
    const doctorId = req.query.doctor_id || req.query.doctorId || req.userId || req.user?._id;
    const clinicId = req.query.clinic_id || req.query.clinicId;
    const filter = { doctor_id: doctorId, is_unavailable: 0 };
    if (clinicId && clinicId !== 'all') filter.clinic_id = clinicId;
    const ranges = await LegacyDateRange.find(filter);
    const [unavailableDates, bookedSlots] = await Promise.all([
      legacyUnavailableDatesFor(doctorId, clinicId),
      bookedSlotsFor(doctorId, clinicId),
    ]);
    return res.status(200).json({ success: true, data: ranges, ranges, existingRanges: ranges, unavailableDates, bookedSlots });
  } catch (error) {
    console.error('Error fetching available ranges:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch available ranges', error: error.message });
  }
};

export const getAvailabilityRanges = async (req, res) => {
  try {
    const doctorId = req.query.doctor_id || req.query.doctorId || req.userId || req.user?._id || req.user?.id;
    const clinicId = req.query.clinic_id || req.query.clinicId;
    if (!doctorId) {
      return res.status(200).json({ success: true, data: [], ranges: [], existingRanges: [], unavailableDates: [] });
    }
    const filter = { doctor_id: doctorId };
    if (clinicId && clinicId !== "all") filter.clinic_id = clinicId;
    const ranges = await LegacyDateRange.find(filter).sort({ createdAt: -1 });
    const [unavailableDates, bookedSlots] = await Promise.all([
      legacyUnavailableDatesFor(doctorId, clinicId, ranges),
      bookedSlotsFor(doctorId, clinicId),
    ]);
    return res.status(200).json({
      success: true,
      data: ranges,
      ranges,
      existingRanges: ranges,
      unavailableDates,
      unavailable_dates: unavailableDates,
      bookedSlots,
      count: ranges.length,
    });
  } catch (error) {
    console.error("Error fetching availability ranges:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch availability ranges", error: error.message });
  }
};

const changeUnavailableDate = async (req, res, blocked) => {
  try {
    const doctorId = req.userId || req.user?._id;
    const requestedDoctor = req.body?.doctor_id || req.body?.doctorId;
    if (!doctorId) return res.status(401).json({ success: false, message: 'Authentication required' });
    if (requestedDoctor && String(requestedDoctor) !== String(doctorId)) {
      return res.status(403).json({ success: false, message: "Cannot change another doctor's availability" });
    }
    const date = req.body?.date || req.body?.unavailable_date;
    try { buildDaySlots([], date); } catch {
      return res.status(400).json({ success: false, message: 'A valid date is required' });
    }
    if (date < indiaDateTime().date) return res.status(400).json({ success: false, message: 'Cannot change past dates' });
    const clinicId = req.body?.clinic_id;
    if (!clinicId) return res.status(400).json({ success: false, message: 'Select a clinic' });
    const clinic = await LegacyClinic.findOne({ _id: String(clinicId), doctor_id: doctorId });
    if (!clinic) return res.status(403).json({ success: false, message: 'Clinic does not belong to this doctor' });
    const filter = { doctor_id: doctorId, clinic_id: String(clinicId), availability_date: date, is_unavailable: true };
    if (blocked) {
      if (!await LegacyDateRange.findOne(filter)) {
        await LegacyDateRange.create({ ...filter, weekday: null, start_time: '00:00:00', end_time: '23:59:00', slot_duration: 15 });
      }
    } else {
      const globalDate = await LegacyUnavailableDate.findOne({ doctor_id: doctorId, unavailable_date: date });
      if (globalDate && req.body?.scope !== 'all') {
        return res.status(409).json({ success: false, message: 'This date is unavailable at all clinics. Choose restore for all clinics.', code: 'GLOBAL_UNAVAILABLE' });
      }
      if (req.body?.scope === 'all') await LegacyUnavailableDate.deleteMany({ doctor_id: doctorId, unavailable_date: date });
      await LegacyDateRange.deleteMany(filter);
    }
    emitAvailabilityUpdated(doctorId);
    return res.json({ success: true, blocked, date, clinic_id: String(clinicId), message: blocked ? 'Clinic marked unavailable for this date' : 'Availability restored; saved timings preserved' });
  } catch (error) {
    console.error('Availability exception failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not update availability. Please try again.' });
  }
};

export const setUnavailableDate = (req, res) => changeUnavailableDate(req, res, true);
export const removeUnavailableDate = (req, res) => changeUnavailableDate(req, res, false);

export const clearAllRanges = async (req, res) => {
  try {
    const doctorId = req.userId || req.user?._id;
    const requestedDoctor = req.body?.doctor_id;
    if (requestedDoctor && String(requestedDoctor) !== String(doctorId)) {
      return res.status(403).json({ success: false, message: "Cannot clear another doctor's availability" });
    }
    const clinicId = req.body?.clinic_id;
    const filter = { doctor_id: doctorId };
    if (clinicId && clinicId !== "all") filter.clinic_id = String(clinicId);
    await LegacyDateRange.deleteMany(filter);
    if (!clinicId || clinicId === "all") {
      await LegacyUnavailableDate.deleteMany({ doctor_id: doctorId });
    }
    emitAvailabilityUpdated(doctorId);
    return res.json({ success: true, message: "Availability cleared successfully" });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Failed to clear availability" });
  }
};

const availabilityController = {
  getAllRanges: getAvailabilityRanges, getAvailableDates: read(true), getAvailableRanges, getAvailabilityRanges, setUnavailableDate, removeUnavailableDate, clearAllRanges,
  addDateRange: handle(async (req, res) => {
    const row = await Availability.create(await payload(req));
    emitAvailabilityUpdated(row.doctor_id);
    res.status(201).json({ success: true, rangeId: String(row._id), range: format(row) });
  }),
  updateDateRange: handle(async (req, res) => {
    const row = await Availability.findById(req.params.id);
    if (!row) throw fail(404, 'Availability not found');
    await doctorScope(req, row.doctor_id);
    const data = await payload(req);
    if (String(row.doctor_id) !== String(data.doctor_id)) throw fail(403, 'Cannot transfer availability');
    Object.assign(row, data); await row.save();
    emitAvailabilityUpdated(row.doctor_id);
    res.json({ success: true, range: format(row) });
  }),
  deleteDateRange: handle(async (req, res) => {
    const doctor_id = await scope(req);
    const id = String(req.params.id || '').trim();
    const requestedClinic = req.query?.clinic_id || req.body?.clinic_id;
    let clinic_id;
    if (requestedClinic) {
      clinic_id = clinicId(String(requestedClinic));
      if (!await Clinic.exists({ _id: clinic_id, doctor_id })) throw fail(404, 'Clinic not found for this doctor');
    }
    const filter = { _id: id, doctor_id, ...(clinic_id ? { clinic_id } : {}) };

    // New ranges are stored in Mongo Availability; older imported ranges can
    // still be in the legacy SQL date_ranges table. Delete from either store,
    // always scoped to the authenticated doctor and selected clinic.
    let row = null;
    if (mongoose.isObjectIdOrHexString(id)) row = await Availability.findOneAndDelete(filter);
    if (!row) row = await LegacyDateRange.findOneAndDelete(filter);

    // Some previously expanded legacy ranges expose a generated row ID in
    // the calendar that differs from the persisted parent ID. Resolve those
    // by the full selected-clinic schedule tuple before returning not found.
    if (!row && clinic_id && req.body?.start_time && req.body?.end_time) {
      const [mongoRows, legacyRows] = await Promise.all([
        Availability.find({ doctor_id, clinic_id }).lean(),
        LegacyDateRange.find({ doctor_id, clinic_id }),
      ]);
      const targetDate = req.body.date ? dateOnly(req.body.date) : null;
      const targetWeekday = req.body.weekday === undefined ? null : Number(req.body.weekday);
      const sameSchedule = candidate => {
        const candidateClinic = String(candidate.clinic_id?._id || candidate.clinic_id?.id || candidate.clinic_id || '');
        const candidateDateValue = candidate.availability_date || candidate.date;
        const candidateDate = candidateDateValue ? String(candidateDateValue).slice(0, 10) : null;
        const candidateWeekday = candidate.weekday === null || candidate.weekday === undefined ? null : Number(candidate.weekday);
        return candidateClinic === clinic_id &&
          String(candidate.start_time || '').slice(0, 5) === String(req.body.start_time).slice(0, 5) &&
          String(candidate.end_time || '').slice(0, 5) === String(req.body.end_time).slice(0, 5) &&
          (targetDate ? candidateDate === targetDate : candidateDate === null && candidateWeekday === targetWeekday);
      };
      const candidate = [...mongoRows, ...legacyRows].find(sameSchedule);
      if (candidate) {
        const candidateId = String(candidate._id || candidate.id || '');
        if (mongoose.isObjectIdOrHexString(candidateId)) {
          row = await Availability.findOneAndDelete({ _id: candidateId, doctor_id, clinic_id });
        }
        if (!row) row = await LegacyDateRange.findOneAndDelete({ _id: candidateId, doctor_id, clinic_id });
      }
    }
    if (!row) throw fail(404, 'Availability not found for this clinic');
    emitAvailabilityUpdated(doctor_id);
    res.json({ success: true });
  }),
  markDateUnavailable: handle(async (req, res) => {
    const doctor_id = await scope(req), unavailable_date = dateOnly(req.body.date);
    if (unavailable_date < todayIST()) throw fail(400, 'Cannot mark a past date');
    await UnavailableDate.findOneAndUpdate({ doctor_id, unavailable_date }, { $set: { doctor_id, unavailable_date } }, { upsert: true, returnDocument: 'after', runValidators: true });
    emitAvailabilityUpdated(doctor_id);
    res.json({ success: true });
  }),
  clearDateRange: handle(async (req, res) => {
    const doctor_id = await scope(req), date = dateOnly(req.body.date);
    await UnavailableDate.deleteMany({ doctor_id, unavailable_date: date });
    await Availability.deleteMany({ doctor_id, availability_date: date, is_unavailable: true });
    emitAvailabilityUpdated(doctor_id);
    res.json({ success: true });
  }),
  clearAllUnavailableDates: handle(async (req, res) => {
    const doctor_id = await scope(req);
    await UnavailableDate.deleteMany({ doctor_id });
    await Availability.deleteMany({ doctor_id, is_unavailable: true });
    emitAvailabilityUpdated(doctor_id);
    res.json({ success: true });
  }),
};

export default availabilityController;
