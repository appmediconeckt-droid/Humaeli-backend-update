// videoCallRoutes.js
import express from "express";
import { videoCallController } from "../controllers/videoCallController.js";
import { getStreamToken } from "../controllers/streamController.js";
import { authenticateToken } from "../middleware/auth.js";

const router = express.Router();

// Stream token for voice/video calls
router.get("/stream/token", authenticateToken, getStreamToken);

// Call Request Management
router.post("/calls/initiate", authenticateToken, videoCallController.initiateCall);
router.get("/calls/pending/:userId", authenticateToken, videoCallController.getPendingRequests);
router.put("/calls/:callId/accept", authenticateToken, videoCallController.acceptCall);
router.put("/calls/:callId/reject", authenticateToken, videoCallController.rejectCall);
router.post("/calls/:callId/resend", authenticateToken, videoCallController.resendCallRequest);

// Call Management
router.post("/calls/:callId/join", authenticateToken, videoCallController.joinCall);
router.put("/calls/:callId/end", authenticateToken, videoCallController.endCall);

// History & Status
router.get("/calls/history/:userId", videoCallController.getCallHistory);
router.get("/calls/active/:userId", videoCallController.getActiveCalls);
router.delete("/calls/:callId", authenticateToken, videoCallController.deleteCall);
router.get("/calls/:callId/details", videoCallController.getCallDetails);

// User Status
router.put("/users/status", videoCallController.updateUserStatus);
router.get("/users/status/:userId", videoCallController.getUserStatus);

// Utility endpoints
// The debug-only all-calls endpoints are deliberately not exposed to app users.

export default router;
