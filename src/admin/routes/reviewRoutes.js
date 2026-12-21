import express from "express";
import { getAllReviews, hideReview } from "../controllers/reviewController.js";
import { verifyAdminToken } from "../middleware/simpleAdminAuth.js";

const router = express.Router();

router.get("/", verifyAdminToken, getAllReviews);
router.put("/:type/:id/hide", verifyAdminToken, hideReview);

export default router;
