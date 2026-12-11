import express from 'express';
import { verifyAdminToken } from '../middleware/simpleAdminAuth.js';
import { getDoctorStaff } from '../controllers/doctorStaffController.js';

const router = express.Router();
router.get('/', verifyAdminToken, getDoctorStaff);
export default router;
