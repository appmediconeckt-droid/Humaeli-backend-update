import Review from "../models/Review.js";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import { recomputeCounselorRating } from "../../controllers/ratingController.js";
import Appointment from "../../models/appointmentModel.js";
import "../../models/clinicModels.js";
import WalkinAppointment from '../../models/walkinAppointmentModel.js';
import User from '../../models/userModel.js';
import { ensureWalkinRatingSchema, walkinRatingRows } from '../../services/walkinRatingService.js';

const getReviewText = review => review.review || review.comment || review.feedback || review.reviewText || review.message || "";

export const normalizeAdminReviews = (reviews, appointments) => {
  const result = reviews.map(item => ({
    _id: `consultant-${item._id}`, type: "consultant", text: getReviewText(item),
    rating: item.stars ?? item.rating ?? 0, status: item.status || "approved", hidden: Boolean(item.hidden),
    user: item.userId || item.user, target: item.counselorId || item.counselor,
    createdAt: item.createdAt,
  }));
  for (const item of appointments) {
    for (const [type, field] of [["doctor", "doctorRating"], ["clinic", "clinicRating"]]) {
      const rating = item[field];
      if (!rating || !Number.isFinite(Number(rating.stars)) || Number(rating.stars) < 1) continue;
      result.push({
        _id: `${type}-${item._id}`, type, text: rating.review || "", rating: Number(rating.stars),
        status: null, hidden: Boolean(rating.hidden), user: item.patient,
        target: type === "doctor" ? item.counselor : item.clinic_id ? { fullName: item.clinic_id.clinic_name } : null,
        createdAt: rating.submittedAt || item.createdAt,
      });
    }
  }
  return result;
};

export const getAllReviews = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const search = String(req.query.search || "").trim().toLowerCase();
    const rating = String(req.query.rating || "");
    const status = String(req.query.status || "");
    const type = String(req.query.type || "");
    const [reviews, appointments] = await Promise.all([
      Review.find({}).populate("userId", "fullName email").populate("counselorId", "fullName email").populate("user", "fullName email").populate("counselor", "fullName email").lean(),
      Appointment.find({ $or: [{ doctorRating: { $exists: true } }, { clinicRating: { $exists: true } }] })
        .select("patient counselor clinic_id doctorRating clinicRating createdAt")
        .populate("patient", "fullName email").populate("counselor", "fullName email")
        .populate("clinic_id", "clinic_name").lean(),
    ]);
    const walkins = await walkinRatingRows();
    const userIds = [...new Set(walkins.flatMap(row => [row.patient_id, row.doctor_id]).filter(Boolean).map(String))];
    const users = userIds.length ? await User.find({ _id: { $in: userIds } }).select('fullName email').lean() : [];
    const userMap = new Map(users.map(user => [String(user._id), user]));
    const clinicIds = [...new Set(walkins.map(row => row.clinic_id).filter(Boolean).map(String))];
    const Clinic = mongoose.models.Clinic;
    const clinics = clinicIds.length ? await Clinic.find({ _id: { $in: clinicIds } }).select('clinic_name').lean() : [];
    const clinicMap = new Map(clinics.map(clinic => [String(clinic._id), clinic]));
    const normalizedWalkins = walkins.map(row => ({ ...row, patient: userMap.get(String(row.patient_id)), counselor: userMap.get(String(row.doctor_id)), clinic_id: clinicMap.get(String(row.clinic_id)) }));
    const filtered = normalizeAdminReviews(reviews, [...appointments, ...normalizedWalkins]).filter(item =>
      (!search || item.text.toLowerCase().includes(search)) &&
      (!rating || Number(item.rating) === Number(rating)) &&
      (!status || item.status === status) && (!type || item.type === type)
    ).sort((a, b) => (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0) || String(a._id).localeCompare(String(b._id)));
    const total = filtered.length;
    const averageRating = total ? Number((filtered.reduce((sum, item) => sum + Number(item.rating || 0), 0) / total).toFixed(1)) : 0;
    return res.json({ success: true, data: filtered.slice((page - 1) * limit, page * limit), stats: { total, averageRating }, pagination: { page, limit, total } });
  } catch (err) {
    console.error("Admin reviews failed:", err.message);
    return res.status(500).json({ success: false, message: "Could not load reviews" });
  }
};

export const hideReview = async (req, res) => {
  try {
    const { type, id } = req.params;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!["consultant", "doctor", "clinic"].includes(type) || !mongoose.isValidObjectId(id) || reason.length < 3 || reason.length > 500)
      return res.status(400).json({ success: false, message: "Valid review and reason (3–500 characters) are required" });
    const field = type === "doctor" ? "doctorRating" : "clinicRating";
    let isWalkin = false;
    let current = type === "consultant" ? await Review.findById(id).lean() : await Appointment.findById(id).lean();
    if (type !== 'consultant' && !current) {
      await ensureWalkinRatingSchema();
      current = await WalkinAppointment.findById(id).lean();
      isWalkin = Boolean(current);
    }
    if (!current || (type !== "consultant" && !current[field])) return res.status(404).json({ success: false, message: "Review not found" });
    if (type === "consultant" ? current.hidden : current[field].hidden) return res.status(409).json({ success: false, message: "Review is already hidden" });
    await AuditLog.create({ adminEmail: req.user?.email, action: "UPDATE", entityType: "CONTENT", entityId: id, entityName: `${type} review`, reason, ipAddress: req.ip, details: "Review hidden from public display" });
    if (type === "consultant") {
      const updated = await Review.findOneAndUpdate({ _id: id, hidden: { $ne: true } }, { $set: { hidden: true } }, { new: true });
      if (!updated) return res.status(409).json({ success: false, message: "Review is already hidden" });
      if (updated.counselorId) await recomputeCounselorRating(updated.counselorId);
    } else {
      const updated = isWalkin
        ? await WalkinAppointment.updateOne({ _id: id, [field]: { $exists: true }, [`${field}.hidden`]: { $ne: true } }, { $set: { [`${field}.hidden`]: true } })
        : await Appointment.findOneAndUpdate({ _id: id, [field]: { $exists: true }, [`${field}.hidden`]: { $ne: true } }, { $set: { [`${field}.hidden`]: true } }, { new: true });
      if (!updated || (isWalkin && !updated.matchedCount)) return res.status(409).json({ success: false, message: "Review is already hidden" });
    }
    return res.json({ success: true, message: "Review hidden" });
  } catch (error) {
    console.error("Hide review failed:", error.message);
    return res.status(500).json({ success: false, message: "Could not hide review" });
  }
};
