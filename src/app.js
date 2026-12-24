// // // // src/app.js
// // // import express from "express";
// // // import cors from "cors";

// // // import { authRoutes } from "./routes/authRoutes.js";
// // // import messageRoutes from "./routes/messageRoutes.js"
// // // import cookieParser from "cookie-parser";
// // // import path from "path";
// // // import { fileURLToPath } from "url";
// // // import http from "http";
// // // import { Server } from "socket.io";
// // // import SocketHandler from "./socket/socketHandler.js"
// // // import callRoutes from "./routes/callRoutes.js"

// // // const __filename = fileURLToPath(import.meta.url);
// // // const __dirname = path.dirname(__filename);

// // // const app = express();
// // // app.use(cookieParser());
// // // app.use(cors());
// // // app.use(express.json());
// // // app.use(express.urlencoded({ extended: true }));

// // // const server = http.createServer(app);
// // // const io = new Server(server, {
// // //   cors: {
// // //     origin: process.env.CLIENT_URL || "http://localhost:3000",
// // //     credentials: true
// // //   }
// // // });

// // // // Initialize socket handler
// // // const socketHandler = new SocketHandler(io);
// // // socketHandler.initialize();

// // // // Serve static files (uploaded images)
// // // app.use('/uploads', express.static(path.join(__dirname, '../uploads')));
// // // app.get('/reset-password/:token', (req, res) => {
// // //     // Send the HTML file
// // //     res.sendFile(path.join(__dirname, 'public', 'reset-password.html'));
// // // });

// // // app.use("/api/auth", authRoutes);
// // // app.use("/api/chat",messageRoutes)
// // // app.use("/api/call",callRoutes)

// // // // export default app;
// // // export default server;

// // // src/app.js
// // import express from "express";
// // import cors from "cors";
// // import cookieParser from "cookie-parser";
// // import path from "path";
// // import { fileURLToPath } from "url";
// // import http from "http";
// // import { Server } from "socket.io";

// // import { authRoutes } from "./routes/authRoutes.js";
// // import videoRoutes from "./routes/videoRoutes.js"
// // import messageRoutes from "./routes/messageRoutes.js";
// // import callRoutes from "./routes/callRoutes.js";
// // import SocketHandler from "./socket/socketHandler.js";

// // const __filename = fileURLToPath(import.meta.url);
// // const __dirname = path.dirname(__filename);

// // const app = express();

// // // ---------------------------
// // // 1. CORS configuration (ONCE)
// // // ---------------------------
// // const allowedOrigins = [
// //   'http://localhost:3000',                 // React dev server
// //   'http://localhost:5173',
// //   'http://192.168.0.138:5173',                       // Vite (if used)
// //   'https://your-frontend-domain.com',      // production domain
// //   'https://td6lmn5q-5000.inc1.devtunnels.ms',
// //   'https://www.humaeli.com'
// //    // your tunnel
// // ];

// // // app.use(cors({
// // //   origin: function (origin, callback) {
// // //     // Allow requests with no origin (like mobile apps, curl, Postman)
// // //     if (!origin) return callback(null, true);
// // //     if (allowedOrigins.indexOf(origin) !== -1) {
// // //       callback(null, true);
// // //     } else {
// // //       console.warn(`CORS blocked origin: ${origin}`);
// // //       callback(new Error('Not allowed by CORS'), false);
// // //     }
// // //   },
// // //   credentials: true,      // ✅ allow cookies to be sent/received
// // //   methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
// // //   allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
// // // }));

// // // ---------------------------
// // // 2. Other middleware
// // // ---------------------------
// // app.use(cors({
// //   origin: function (origin, callback) {
// //     // ✅ Allow requests with no origin (file:// protocol, mobile apps, Postman, etc.)
// //     if (!origin) return callback(null, true);

// //     // Also check against allowed origins
// //     if (allowedOrigins.indexOf(origin) !== -1) {
// //       callback(null, true);
// //     } else {
// //       console.warn(`CORS blocked origin: ${origin}`);
// //       callback(new Error('Not allowed by CORS'), false);
// //     }
// //   },
// //   credentials: true,
// //   methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
// //   allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
// // }));
// // app.use(helmet());
// // app.use(compression());
// // app.use(cookieParser());
// // app.use(express.json());
// // app.use(express.urlencoded({ extended: true }));

// // // ---------------------------
// // // 3. Static files
// // // ---------------------------
// // app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// // // Serve password reset HTML page
// // app.get('/reset-password/:token', (req, res) => {
// //   res.sendFile(path.join(__dirname, 'public', 'reset-password.html'));
// // });

// // // ---------------------------
// // // 4. Routes
// // // ---------------------------
// // app.use("/api/auth", authRoutes);
// // app.use("/api/chat", messageRoutes);
// // app.use("/api/call", callRoutes);
// // app.use("/api/video",videoRoutes);
// // // ---------------------------
// // // 5. HTTP & Socket.IO server
// // // ---------------------------
// // const server = http.createServer(app);
// // const io = new Server(server, {
// //   cors: {
// //     origin: process.env.CLIENT_URL || "http://localhost:3000",
// //     credentials: true
// //   }
// // });

// // // Initialize socket handler
// // const socketHandler = new SocketHandler(io);
// // socketHandler.initialize();

// // export default server;

// // src/app.js
// import express from "express";
// import cors from "cors";
// import helmet from "helmet";  // Add this
// import compression from "compression";  // Add this
// import cookieParser from "cookie-parser";
// import path from "path";
// import { fileURLToPath } from "url";
// import http from "http";
// import { Server } from "socket.io";
// import { authRoutes } from "./routes/authRoutes.js";
// import videoRoutes from "./routes/videoRoutes.js";
// import messageRoutes from "./routes/messageRoutes.js";
// import callRoutes from "./routes/callRoutes.js";
// import SocketHandler from "./socket/socketHandler.js";

// const __filename = fileURLToPath(import.meta.url);
// const __dirname = path.dirname(__filename);

// const app = express();
// app.use(express.json());
// // ---------------------------
// // 1. CORS configuration
// // ---------------------------
// const allowedOrigins = [
//   'https://your-frontend-origin.com',
//   'http://localhost:3000',
//   'http://localhost:5173',
//   'http://192.168.0.138:5173',
//   'https://your-frontend-domain.com',
//   'https://td6lmn5q-5000.inc1.devtunnels.ms',
//   'https://www.humaeli.com'
// ];

// app.use(cors({
//   origin: function (origin, callback) {
//     if (!origin) return callback(null, true);
//     if (allowedOrigins.indexOf(origin) !== -1) {
//       callback(null, true);
//     } else {
//       console.warn(`CORS blocked origin: ${origin}`);
//       callback(new Error('Not allowed by CORS'), false);
//     }
//   },
//   credentials: true,
//   methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
//   allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
// }));

// app.use(express.urlencoded({ extended: true }));
// app.use(helmet());
// app.use(compression());
// app.use(cookieParser());

// // ---------------------------
// // 3. Static files
// // ---------------------------
// app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// // Serve password reset HTML page
// app.get('/reset-password/:token', (req, res) => {
//   res.sendFile(path.join(__dirname, 'public', 'reset-password.html'));
// });

// // ---------------------------
// // 4. Routes
// // ---------------------------
// app.use("/api/auth", authRoutes);
// app.use("/api/chat", messageRoutes);
// app.use("/api/call", callRoutes);
// app.use("/api/video", videoRoutes);

// // ---------------------------
// // 5. HTTP & Socket.IO server
// // ---------------------------
// const server = http.createServer(app);
// const io = new Server(server, {
//   cors: {
//     origin: process.env.CLIENT_URL || "http://localhost:3000",
//     credentials: true
//   }
// });

// // Initialize socket handler
// const socketHandler = new SocketHandler(io);
// socketHandler.initialize();

// export default server;

// src/app.js
import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import mongoose from "./persistence/mongoose.js";
import { verifyMySQLConnection } from "./config/db.js";
import { createDatabaseStartup } from "./config/databaseStartup.js";
import path from "path";
import { fileURLToPath } from "url";
import http from "http";
import { Server } from "socket.io";
import authRoutes from "./routes/authRoutes.js";
import videoRoutes from "./routes/videoRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import prescriptionRoutes from "./routes/prescriptionRoutes.js";
import callRoutes from "./routes/callRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import appointmentRoutes from "./routes/appointmentRoutes.js";
import { markExpiredAppointmentsNoShow } from "./controllers/appointmentController.js";
import { getMyChatHistory } from "./controllers/chatController.js";
import { getPaymentConfig } from "./controllers/messageController.js";
import { settleInactiveChatSessions } from "./services/paidSessionService.js";
import walletRoutes from "./routes/walletRoutes.js";
import providerPaymentRoutes from './routes/providerPaymentRoutes.js';
import notificationRoutes from "./routes/notificationRoutes.js";
import progressRoutes from "./routes/progressRoutes.js";
import locationRoutes from "./routes/locationRoutes.js";
import ratingRoutes from "./routes/ratingRoutes.js";
import ratingsApiRoutes from "./routes/ratingsApiRoutes.js";
import SocketHandler from "./socket/socketHandler.js";
import { authenticateSocket } from "./middleware/auth.js";
import { authMiddleware } from "./middleware/authMiddleware.js";
import { resetAllUsersPresence } from "./utils/presenceManager.js";
// import adminRoutes from "./routes/adminRoutes.js";
// import { initChatCleanupJob } from "./jobs/chatCleanupJob.js";
import forgotPasswordRoutes from "./routes/forgotPasswordRoutes.js";
import translateRoutes from "./routes/translateRoutes.js";
import avatarRoutes from "./routes/avatarRoutes.js";
import aiRoutes from "./routes/aiRoutes.js";
import aiRealtimeRoute from "./routes/aiRealtimeRoute.js"
import { expirePendingPaidChatRequests } from "./services/paidSessionService.js";
import { getEmailDeliveryDiagnostics } from "./services/otpService.js";
import { apiFreshness } from "./middleware/apiFreshness.js";
import adminAuthRoutes from "./admin/routes/simpleAuthRoutes.js";
import adminUserRoutes from "./admin/routes/userRoutes.js";
import adminCounselorRoutes from "./admin/routes/counselorRoutes.js";
import adminDashboardRoutes from "./admin/routes/dashboardRoutes.js";
import adminDoctorStaffRoutes from "./admin/routes/doctorStaffRoutes.js";
import adminRevenueRoutes from "./admin/routes/revenueRoutes.js";
import adminPayoutRoutes from "./admin/routes/payoutRoutes.js";
import adminLocationRoutes from "./admin/routes/locationRoutes.js";
import adminSettingsRoutes from "./admin/routes/settingsRoutes.js";
import festivalThemeRoutes from "./routes/festivalThemeRoutes.js";
import feedbackRoutes from "./routes/feedbackRoutes.js";
import adminNotificationRoutes from "./admin/routes/notificationRoutes.js";
import adminReviewRoutes from "./admin/routes/reviewRoutes.js";
import adminPaymentRoutes from "./admin/routes/paymentRoutes.js";
import adminSupportRoutes from "./admin/routes/supportRoutes.js";
import adminRefundRoutes from "./admin/routes/refundRoutes.js";
import availabilityRoutes from './routes/availabilityRoutes.js';
import clinicRoutes from "./routes/clinicRoutes.js";
import doctorBreakRoutes from "./routes/doctorBreakRoutes.js";
import staffRoutes from './routes/staffRoutes.js';
import walkinAppointmentRoutes from './routes/walkinAppointmentRoutes.js';
import followupRoutes from './routes/followupRoutes.js';
import leaveRoutes from './routes/leaveRoutes.js';
import medicationRoutes from './routes/medicationRoutes.js';
import facilityRoutes from './routes/facilityRoutes.js';
import queueRoutes from './routes/queueRoutes.js';
import displayRoutes from './routes/displayRoutes.js';
import ledPageRoutes from './routes/ledPageRoutes.js';
import clinicQrRoutes from './routes/clinicQrRoutes.js';
import { corsOptions, httpCorsOptions, isAllowedOrigin } from "./config/cors.js";



const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('etag');
app.use(cors(httpCorsOptions));
app.options(/.*/, cors(httpCorsOptions));
app.use('/api', apiFreshness);

// Use a tolerant JSON parser: accept text for application/json, keep raw body,
// attempt strict JSON.parse, and retry after trimming a single trailing quote.
// Selfie data URLs are considerably larger than normal JSON payloads. Keep a
// bounded limit that accepts a compressed camera image while preventing an
// unbounded request body.
app.use(express.text({ type: 'application/json', limit: process.env.JSON_BODY_LIMIT || '8mb' }));
app.use((req, res, next) => {
  if (!req.is || !req.is('application/json')) return next();

  req.rawBody = typeof req.body === 'string' ? req.body : undefined;

  if (!req.rawBody) return next();

  // First try strict parse
  try {
    req.body = JSON.parse(req.rawBody);
    return next();
  } catch (err) {
    // Try trimming trailing whitespace and a possible stray quote
    let candidate = req.rawBody.trimEnd();
    if (candidate.endsWith("'") || candidate.endsWith('"')) {
      candidate = candidate.slice(0, -1);
    }

    try {
      req.body = JSON.parse(candidate);
      // update rawBody to the fixed version for logging
      req.rawBody = candidate;
      return next();
    } catch (err2) {
      // expose original parse error to the error handler
      const parseErr = new SyntaxError(err.message || 'Invalid JSON');
      parseErr.type = 'entity.parse.failed';
      return next(parseErr);
    }
  }
});

const DB_STATE_LABEL = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

app.use(express.urlencoded({ extended: true }));
app.use(helmet());
app.use(compression());
app.use(cookieParser());

// ---------------------------
// 3. Static files
// ---------------------------

app.use('/api/festival-assets', express.static(path.join(__dirname, 'public', 'festival-assets'), { fallthrough: false, maxAge: '5m' }));
app.use("/uploads", express.static(path.join(__dirname, "../uploads"), {
  setHeaders: (res, filePath) => {
    if (/\.(?:jpe?g|png|webp)$/i.test(filePath)) res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  },
}));

// Serve password reset HTML page
app.get("/reset-password/:token", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "reset-password.html"));
});

// Public account-deletion instructions. This URL can be shared in app-store
// listings and remains available even when a user cannot sign in.
app.get(["/delete-account", "/account-deletion"], (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "delete-account.html"));
});

app.get("/account-deletion.css", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "account-deletion.css"));
});

// ---------------------------
// 4. Routes
// ---------------------------
app.get("/", (_req, res) => {
  res.set('Cache-Control', 'no-store').json({
    service: "humaeli-backend",
    status: app.locals.databaseReady !== false && mongoose.connection.readyState === 1 ? "ready" : "database_unavailable",
    health: "/api/health",
  });
});

app.get("/api/health", (_req, res) => {
  const dbState = mongoose.connection.readyState;
  const dbStatus = DB_STATE_LABEL[dbState] || "unknown";
  const isHealthy = dbState === 1 && app.locals.databaseReady !== false;

  res.status(isHealthy ? 200 : 503).json({
    success: isHealthy,
    status: isHealthy ? "ok" : "degraded",
    service: "humaeli-backend",
    environment: process.env.NODE_ENV || "development",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    features: {
      landingStats: true,
    },
    mail: getEmailDeliveryDiagnostics(),
    db: {
      engine: "mysql",
      database: mongoose.connection.name || process.env.MYSQL_DATABASE || "humaeli",
      state: dbStatus,
      readyState: dbState,
      lastError: app.locals.databaseLastError || null,
    },
  });
});

app.get("/api/db-test", async (_req, res) => {
  try {
    const details = await verifyMySQLConnection();
    res.json({
      success: true,
      message: "MySQL connection working",
      database: details.database,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error(error.stack || error);
    res.status(500).json({
      success: false,
      message: "MySQL connection failed",
      error: error.message || String(error),
    });
  }
});

// The entry point enables this gate before listening; isolated app tests may
// still supply their own model stubs without running the database bootstrap.
const databaseUnavailable = () => app.locals.databaseReady === false ||
  (app.locals.databaseReady === true && mongoose.connection.readyState !== 1);
app.use('/api', (_req, res, next) => {
  if (!databaseUnavailable()) return next();
  res.set('Retry-After', '5').status(503).json({
    success: false,
    code: 'DATABASE_UNAVAILABLE',
    message: 'Database is temporarily unavailable. Please try again shortly.',
  });
});

app.use("/api/auth", authRoutes);
app.get("/api/chat/payment-config", getPaymentConfig);
app.use("/api/chat", messageRoutes);
app.use("/api/prescriptions", prescriptionRoutes);
app.get("/api/ai-chat/history", authMiddleware, getMyChatHistory);
app.use("/api/ai-chat", chatRoutes); // <--- We mounted our AI chat here!
app.use("/api/progress", progressRoutes); // <--- Mood tracking & progress endpoints
app.use("/api/call", callRoutes);
app.use("/api/video", videoRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/wallet", walletRoutes);
app.use('/api/payments', providerPaymentRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/location", locationRoutes);
app.use("/api/counselors", ratingRoutes);
app.use("/api/ratings", ratingsApiRoutes);
app.use("/api/avatar", avatarRoutes); // <--- Avatar generation with OpenAI
// app.use("/api/admin", adminRoutes); // <--- Admin endpoints (cleanup, stats, etc.)
app.use('/api/auth', forgotPasswordRoutes);
app.use('/api/translate', translateRoutes);
app.use("/api/ai", aiRoutes);
app.use('/api/availability', availabilityRoutes);
app.use("/api/clinics", clinicRoutes);
app.use("/api/doctor-breaks", doctorBreakRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/walkin-appointments', walkinAppointmentRoutes);
app.use('/api/followups', followupRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/medications', medicationRoutes);

// ─── Queue Management System ────────────────────────────────────────────────
app.use('/api/facilities', facilityRoutes);
app.use('/api/queue', queueRoutes);
app.use('/api/displays', displayRoutes);
app.use('/api/qr', clinicQrRoutes);
app.use(ledPageRoutes);

app.use("/api/ai/realtime", aiRealtimeRoute);
app.get("/api/admin/health", (_req, res) => {
  res.json({ success: true, message: "Admin API is running" });
});
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin/counselors", adminCounselorRoutes);
app.use("/api/admin/dashboard", adminDashboardRoutes);
app.use("/api/admin/doctor-staff", adminDoctorStaffRoutes);
app.use("/api/admin/revenue", adminRevenueRoutes);
app.use("/api/admin/payouts", adminPayoutRoutes);
app.use("/api/admin/location", adminLocationRoutes);
app.use("/api/admin/settings", adminSettingsRoutes);
app.use("/api/festival-themes", festivalThemeRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/admin/notifications", adminNotificationRoutes);
app.use("/api/admin/reviews", adminReviewRoutes);
app.use("/api/admin/payments", adminPaymentRoutes);
app.use("/api/admin/support", adminSupportRoutes);
app.use("/api/admin/refunds", adminRefundRoutes);
// Reconcile completed visits and cancel absent patients after 24 hours.
// Appointment history is retained.
export const startDatabaseJobs = createDatabaseStartup(mongoose.connection, async () => {
  if (process.env.NODE_ENV === "test") return;
  const { startPromotionJobWorker } = await import('./admin/jobs/promotionJobWorker.js');
  startPromotionJobWorker();
  const { reconcileFollowUps } = await import('./services/followUpLifecycle.js');
  let followUpRunning = false;
  const runFollowUpReconciliation = async () => {
    if (mongoose.connection.readyState !== 1 || followUpRunning) return;
    followUpRunning = true;
    try { await reconcileFollowUps(); }
    catch (error) { console.error('Follow-up reconciliation failed:', error.message); }
    finally { followUpRunning = false; }
  };
  const followUpInterval = setInterval(runFollowUpReconciliation, 5 * 60 * 1000);
  followUpInterval.unref?.();
  void runFollowUpReconciliation();
  await resetAllUsersPresence();
  const { reconcileDoctorSettlements } = await import('./services/doctorSettlementService.js');
  const doctorPayoutInterval = setInterval(() => {
    if (mongoose.connection.readyState !== 1) return;
    reconcileDoctorSettlements().catch(error => console.error('Doctor payout reconciliation failed:', error.message));
  }, 60000);
  doctorPayoutInterval.unref?.();
  let appointmentCleanupRunning = false;
  const runAppointmentCleanup = async () => {
    if (mongoose.connection.readyState !== 1 || appointmentCleanupRunning) return;
    appointmentCleanupRunning = true;
    try { await markExpiredAppointmentsNoShow(); }
    catch (error) { console.error("Appointment cleanup failed:", error.message); }
    finally { appointmentCleanupRunning = false; }
  };
  const appointmentCleanupInterval = setInterval(runAppointmentCleanup, 60 * 1000);
  appointmentCleanupInterval.unref?.();
  void runAppointmentCleanup();
  const chatBillingSettlementInterval = setInterval(() => {
    if (mongoose.connection.readyState !== 1) return;
    settleInactiveChatSessions().catch((error) => {
      console.error("Inactive chat billing settlement failed:", error.message);
    });
  }, 30 * 1000);
  chatBillingSettlementInterval.unref?.();
  settleInactiveChatSessions().catch((error) => {
    console.error("Initial inactive chat billing settlement failed:", error.message);
  });
  void runAppointmentCleanup();

  const paidChatExpiryInterval = setInterval(() => {
    if (mongoose.connection.readyState !== 1) return;
    expirePendingPaidChatRequests().catch((error) => {
      console.error("Paid chat expiry cleanup failed:", error.message);
    });
  }, 5 * 60 * 1000);
  paidChatExpiryInterval.unref?.();
  expirePendingPaidChatRequests().catch((error) => {
    console.error("Initial paid chat expiry cleanup failed:", error.message);
  });
});

// ---------------------------
// 5. HTTP & Socket.IO server
// ---------------------------
const server = http.createServer(app);

const parseSocketTransports = (value) => {
  const transports = String(value || "")
    .split(",")
    .map((transport) => transport.trim().toLowerCase())
    .filter((transport) => transport === "websocket" || transport === "polling");

  return transports.length ? transports : ["websocket", "polling"];
};

const socketTransports = parseSocketTransports(process.env.SOCKET_TRANSPORTS);

// Create Socket.IO server. WebSocket is preferred for real-time delivery, with
// polling kept as a fallback for networks/tunnels that cannot upgrade.
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) return callback(null, true);
      return callback(new Error("Not allowed by CORS"), false);
    },
    methods: ["GET", "POST", "OPTIONS"],
    credentials: true,
  },
  transports: socketTransports,
  allowUpgrades: socketTransports.includes("websocket"),
  pingTimeout: 60000,
  pingInterval: 25000,
  path: "/socket.io/",
  allowEIO3: true,
  maxHttpBufferSize: 1e7,
});

io.use((_socket, next) => {
  if (databaseUnavailable()) return next(new Error('Database is temporarily unavailable'));
  next();
});
io.use(authenticateSocket);

// Make io accessible globally for your controllers
global.io = io;

// Initialize your existing socket handler (for chat, etc.)
const socketHandler = new SocketHandler(io);
socketHandler.initialize();
global.socketHandler = socketHandler;

// ─── Queue Display Socket Rooms ──────────────────────────────────────────────
// TV displays and doctor dashboards join these rooms to receive real-time updates:
//   doctor:{doctorId}         → doctor's own dashboard
//   department:{departmentId} → department TV display
//   facility:{facilityId}     → hospital-wide / floor TV display
//
// Joining is done client-side by emitting:
//   socket.emit('joinQueueRoom', { type: 'doctor', id: doctorId })
//   socket.emit('joinQueueRoom', { type: 'department', id: departmentId })
//   socket.emit('joinQueueRoom', { type: 'facility', id: facilityId })
io.on('connection', (socket) => {
  socket.on('joinQueueRoom', ({ type, id }) => {
    if (!type || !id) return;
    const validTypes = ['doctor', 'department', 'facility'];
    if (!validTypes.includes(type)) return;
    const room = `${type}:${id}`;
    socket.join(room);
    socket.emit('joinedQueueRoom', { room });
  });

  socket.on('leaveQueueRoom', ({ type, id }) => {
    if (!type || !id) return;
    const room = `${type}:${id}`;
    socket.leave(room);
  });
});

export { app };
export default server;

// Central error handler to catch JSON parse errors and log raw body
app.use((err, req, res, next) => {
  if (err && (err instanceof SyntaxError || err.type === 'entity.parse.failed')) {
    console.error('JSON parse error:', err.message);
    console.error('Raw request body:', req.rawBody);
    return res.status(400).json({
      success: false,
      message: 'Invalid JSON in request body',
      error: err.message,
    });
  }

  // pass through
  next(err);
});
