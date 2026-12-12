import express from 'express';
import { verifyAdminToken } from '../middleware/simpleAdminAuth.js';
import { getDoctorStaff, updateDoctorStaff, setDoctorStaffStatus } from '../controllers/doctorStaffController.js';

const router = express.Router();
router.get('/', verifyAdminToken, getDoctorStaff);
router.put('/:type/:id', verifyAdminToken, updateDoctorStaff);
router.put('/:type/:id/status', verifyAdminToken, setDoctorStaffStatus);
export default router;
