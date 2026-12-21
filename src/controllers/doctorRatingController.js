import { emitAppointmentUpdated } from '../services/portalRealtimeService.js';
import { withRatingLock, summarizeAppointmentRatings } from '../services/doctorRatingService.js';
import mongoose from '../persistence/mongoose.js';
import { Clinic } from '../models/clinicModels.js';
import Appointment from '../models/appointmentModel.js';
import WalkinAppointment from '../models/walkinAppointmentModel.js';
import { ensureWalkinRatingSchema, walkinRatingRows } from '../services/walkinRatingService.js';

async function walkinRating(req, res, type, editing = false) {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid appointment.' });
  const field = `${type}Rating`;
  const { rating, review = '' } = req.body || {};
  if (req.method !== 'DELETE' && (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof review !== 'string' || review.trim().length > 500))
    return res.status(400).json({ error: 'Choose 1–5 stars and a review of up to 500 characters.' });
  try {
    await ensureWalkinRatingSchema();
    const visit = await WalkinAppointment.findOne({ _id: req.params.id, patient_id: req.user._id }).lean();
    if (!visit) return res.status(404).json({ error: 'Appointment not found.' });
    const target = type === 'doctor' ? visit.doctor_id : visit.clinic_id;
    if (!target || (type === 'clinic' && !await Clinic.exists({ _id: target }))) return res.status(400).json({ error: 'Clinic not found for this appointment.' });
    return await withRatingLock(type, target, async () => {
      const fresh = await WalkinAppointment.findOne({ _id: req.params.id, patient_id: req.user._id }).lean();
      if (editing) {
        if (!fresh?.[field] || fresh[field].hidden) return res.status(404).json({ error: 'Review not found or unavailable for editing.' });
      } else {
        if (fresh?.appointment_status !== 'completed') return res.status(400).json({ error: 'You can rate after your appointment is completed.' });
        const onlineFilter = { patient: req.user._id, [type === 'doctor' ? 'counselor' : 'clinic_id']: target, [field]: { $exists: true } };
        const walkinFilter = { patient_id: req.user._id, [type === 'doctor' ? 'doctor_id' : 'clinic_id']: target, [field]: { $exists: true } };
        if (await Appointment.exists(onlineFilter) || await WalkinAppointment.findOne(walkinFilter).lean()) return res.status(409).json({ error: `You have already rated this ${type}.` });
      }
      const value = req.method === 'DELETE' ? null : { ...(editing ? fresh[field] : { submittedAt: new Date() }), stars: rating, review: review.trim() };
      await WalkinAppointment.updateOne({ _id: req.params.id, patient_id: req.user._id }, { $set: { [field]: value } });
      emitAppointmentUpdated({ patient: req.user._id, counselor: visit.doctor_id });
      global.io?.emit?.('counselor-directory-updated', {});
      return res.status(editing ? 200 : 201).json({ success: true, [field]: value });
    });
  } catch (error) {
    console.error('Walk-in rating failed:', error.message);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Rating could not be saved. Please try again.' });
  }
}

export async function changeAppointmentRating(req, res) {
  const type = req.params.type;
  if (!['doctor', 'clinic'].includes(type) || !mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid review.' });
  if (req.query?.source === 'walkin') return walkinRating(req, res, type, true);
  const field = `${type}Rating`;
  const filter = { _id: req.params.id, patient: req.user._id, [field]: { $exists: true }, [`${field}.hidden`]: { $ne: true } };
  try {
    let update;
    if (req.method === 'DELETE') update = { $unset: { [field]: 1 } };
    else {
      const { rating, review } = req.body || {};
      if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof review !== 'string' || review.trim().length > 500) return res.status(400).json({ error: 'Choose 1–5 stars and a review of up to 500 characters.' });
      update = { $set: { [`${field}.stars`]: rating, [`${field}.review`]: review.trim() } };
    }
    const updated = await Appointment.findOneAndUpdate(filter, update, { new: true, runValidators: true });
    if (!updated) return res.status(404).json({ error: 'Review not found or unavailable for editing.' });
    emitAppointmentUpdated({ patient: req.user._id, counselor: updated.counselor });
    global.io?.emit?.('counselor-directory-updated', {});
    return res.json({ success: true, [field]: updated[field] || null });
  } catch (error) {
    console.error('Changing appointment review failed:', error.message);
    return res.status(500).json({ error: 'Review could not be updated.' });
  }
}

export async function submitDoctorRating(req, res) {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only patients can rate their doctor.' });
  if (req.query?.source === 'walkin') return walkinRating(req, res, 'doctor');
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid appointment.' });
  const { rating, review = '' } = req.body;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof review !== 'string' || review.trim().length > 500) {
    return res.status(400).json({ error: 'Choose 1–5 stars and a review of up to 500 characters.' });
  }
  try {
    const appointment = await Appointment.findOne({ _id: req.params.id, patient: req.user._id })
      .populate('counselor', 'role accountType').lean();
    if (!appointment) return res.status(404).json({ error: 'Appointment not found.' });
    if (appointment.status !== 'completed') return res.status(400).json({ error: 'You can rate the doctor after your appointment is completed.' });
    if (appointment.counselor?.role !== 'doctor' && appointment.counselor?.accountType !== 'doctor') {
      return res.status(400).json({ error: 'This appointment is not with a doctor.' });
    }
    return await withRatingLock('doctor', appointment.counselor?._id || appointment.counselor, async () => {
      const previous = await Appointment.exists({ patient: req.user._id, counselor: appointment.counselor?._id || appointment.counselor, doctorRating: { $exists: true } });
      await ensureWalkinRatingSchema();
      const previousWalkin = await WalkinAppointment.findOne({ patient_id: req.user._id, doctor_id: appointment.counselor?._id || appointment.counselor, doctorRating: { $exists: true } }).lean();
      if (previous || previousWalkin) return res.status(409).json({ error: 'You have already rated this doctor.' });
      const doctorRating = { stars: rating, review: review.trim(), submittedAt: new Date() };
      // Retain the appointment-level conditional update as an additional guard.
      const saved = await Appointment.findOneAndUpdate({
        _id: appointment._id, patient: req.user._id, status: 'completed',
        doctorRating: { $exists: false },
      }, { $set: { doctorRating } }, { new: true, runValidators: true });
      if (!saved) return res.status(409).json({ error: 'This appointment has already been rated.' });
      emitAppointmentUpdated({ patient: req.user._id, counselor: appointment.counselor });
      global.io?.emit?.('counselor-directory-updated', {});
      return res.status(201).json({ doctorRating: saved.doctorRating });
    });
  } catch (error) {
    console.error('Doctor rating failed:', error.message);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Rating could not be saved. Please try again.' });
  }
}

export async function submitClinicRating(req, res) {
  if (req.user.role !== 'user') return res.status(403).json({ error: 'Only patients can rate their clinic.' });
  if (req.query?.source === 'walkin') return walkinRating(req, res, 'clinic');
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid appointment.' });
  const { rating, review = '' } = req.body;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof review !== 'string' || review.trim().length > 500) {
    return res.status(400).json({ error: 'Choose 1–5 stars and a review of up to 500 characters.' });
  }
  try {
    const appointment = await Appointment.findOne({ _id: req.params.id, patient: req.user._id })
      .populate('counselor', 'role accountType').lean();
    if (!appointment) return res.status(404).json({ error: 'Appointment not found.' });
    if (appointment.status !== 'completed') return res.status(400).json({ error: 'You can rate the clinic after your appointment is completed.' });
    if (!appointment.clinic_id || !await Clinic.exists({ _id: appointment.clinic_id })) return res.status(400).json({ error: 'Clinic not found for this appointment.' });
    return await withRatingLock('clinic', appointment.clinic_id?._id || appointment.clinic_id, async () => {
      const previous = await Appointment.exists({ patient: req.user._id, clinic_id: appointment.clinic_id?._id || appointment.clinic_id, clinicRating: { $exists: true } });
      await ensureWalkinRatingSchema();
      const previousWalkin = await WalkinAppointment.findOne({ patient_id: req.user._id, clinic_id: appointment.clinic_id?._id || appointment.clinic_id, clinicRating: { $exists: true } }).lean();
      if (previous || previousWalkin) return res.status(409).json({ error: 'You have already rated this clinic.' });
      const clinicRating = { stars: rating, review: review.trim(), submittedAt: new Date() };
      // Retain the appointment-level conditional update as an additional guard.
      const saved = await Appointment.findOneAndUpdate({
        _id: appointment._id, patient: req.user._id, status: 'completed',
        clinicRating: { $exists: false },
      }, { $set: { clinicRating } }, { new: true, runValidators: true });
      if (!saved) return res.status(409).json({ error: 'This appointment has already been rated.' });
      emitAppointmentUpdated({ patient: req.user._id, counselor: appointment.counselor });
      global.io?.emit?.('counselor-directory-updated', {});
      return res.status(201).json({ clinicRating: saved.clinicRating });
    });
  } catch (error) {
    console.error('Doctor rating failed:', error.message);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Rating could not be saved. Please try again.' });
  }
}

export async function getDoctorRatingSummary(req, res) {
  try {
    const doctorId = req.user._id || req.userId;
    // Reviewer names are available only through this authenticated doctor route.
    // Scope by the signed-in doctor, never a doctor ID supplied by the client.
    const rows = await Appointment.find({ counselor: doctorId, $or: [
      { doctorRating: { $exists: true } }, { clinicRating: { $exists: true } },
    ] }).select('counselor clinic_id patient doctorRating clinicRating')
      .populate('patient', 'fullName anonymous').lean();
    const walkins = await walkinRatingRows({ doctor_id: doctorId });
    const User = (await import('../models/userModel.js')).default;
    const patientIds = [...new Set(walkins.map(row => row.patient_id).filter(Boolean).map(String))];
    const patients = patientIds.length ? await User.find({ _id: { $in: patientIds } }).select('fullName anonymous').lean() : [];
    const patientMap = new Map(patients.map(patient => [String(patient._id), patient]));
    const allRows = [...rows, ...walkins.map(row => ({ ...row, patient: patientMap.get(String(row.patient_id)) || row.patient_id }))];
    const summary = summarizeAppointmentRatings(allRows, 'doctor', { includeReviewer: true }).get(String(doctorId));
    const clinics = summarizeAppointmentRatings(allRows, 'clinic', { includeReviewer: true });
    const ownedClinics = await Clinic.find({ doctor_id: doctorId }).select('_id clinic_name').lean();
    const newest = reviews => [...reviews].sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
    return res.json({ rating: summary?.rating || 0, ratingCount: summary?.ratingCount || 0,
      distribution: summary?.distribution || {}, reviews: newest(summary?.reviews || []),
      clinics: ownedClinics.map(clinic => {
        const value = clinics.get(String(clinic._id));
        return { clinicId: String(clinic._id), name: clinic.clinic_name, rating: value?.rating || 0,
          ratingCount: value?.ratingCount || 0, distribution: value?.distribution || {}, reviews: newest(value?.reviews || []) };
      }) });
  } catch (error) {
    return res.status(500).json({ error: 'Ratings could not be loaded. Please try again.' });
  }
}
