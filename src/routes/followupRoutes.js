import { protect, allowRoles } from '../middleware/authMiddleware.js';
import express from 'express';
import {
    createFollowUp,
    getAllFollowUps,
    getTodayFollowUps,
    getFollowUpById,
    updateFollowUp,
    deleteFollowUp,
    getMyFollowUps,
    linkFollowUpAppointment,
    cancelFollowUp,
    getAppointmentCandidates,
} from '../controllers/followupController.js';

const router = express.Router();
router.use(protect);
router.get('/mine', allowRoles('user'), getMyFollowUps);
router.get('/appointment/:appointmentId/candidates', allowRoles('doctor', 'admin', 'assistant', 'nurse', 'receptionist'), getAppointmentCandidates);
router.post('/:id/link-appointment', allowRoles('user', 'doctor', 'admin', 'assistant', 'nurse', 'receptionist'), linkFollowUpAppointment);
router.use(allowRoles('doctor', 'admin', 'assistant', 'nurse'));

// Routes
router.post('/', createFollowUp);
router.get('/', getAllFollowUps);
router.get('/today', getTodayFollowUps);
router.get('/:id', getFollowUpById);
router.put('/:id', updateFollowUp);
router.patch('/:id/reschedule', updateFollowUp);
router.patch('/:id/cancel', cancelFollowUp);
router.delete('/:id', deleteFollowUp);

export default router;
