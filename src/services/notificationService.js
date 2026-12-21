import { emitResourceUpdated } from "./portalRealtimeService.js";
import Notification from "../models/Notification.js";
import User from "../models/userModel.js";
import NotificationToken from "../models/NotificationToken.js";
import Session from "../models/sessionModel.js";
import CounselorOnlineSubscription from "../models/CounselorOnlineSubscription.js";
import { sendPushNotification } from "./pushNotificationService.js";

const enabledNotificationTypes = new Set([
  "appointment",
  "payment",
  "message",
  "call",
  "system",
]);

const notificationTypeToPushType = {
  appointment: "APPOINTMENT",
  payment: "PAYMENT",
  message: "CHAT_MESSAGE",
  call: "INCOMING_CALL",
  system: "SYSTEM",
};

// Chat push payloads may reach a lock screen or third-party push service.
// Keep navigation metadata only; never copy message text or arbitrary extras.
export function chatPushData(data = {}) {
  const keys = ['type', 'chatId', 'storageChatId', 'publicChatId', 'userId', 'counselorId', 'senderId', 'senderRole', 'senderName', 'senderPhoto', 'recipientRole', 'messageId', 'contentType', 'userName', 'counselorName', 'counselorPhoto'];
  return Object.fromEntries(keys.filter(key => data[key] != null).map(key => [key, data[key]]));
}

export const createNotification = async ({
  recipientId,
  actorId = null,
  type = 'system',
  title,
  message,
  data = {},
  actionUrl = '',
  pushDataOnly = false,
  pushType = null,
}) => {
  if (!recipientId) return null;
  if (!enabledNotificationTypes.has(type)) return null;

  const notification = await Notification.create({
    recipientId,
    actorId,
    type,
    title,
    message,
    data,
    actionUrl,
  });

  const payload = notification.toObject();
  if (type === "payment") emitResourceUpdated("wallet", [recipientId]);
  if (type === "appointment") emitResourceUpdated("appointments", [recipientId]);
  if (type === "message") emitResourceUpdated("chats", [recipientId]);
  if (global.io) {
    const recipient = String(recipientId);
    const rooms = [
      `user_${recipient}`,
      `counsellor_${recipient}`,
      `counselor_${recipient}`,
    ];
    rooms.forEach((room) => global.io.to(room).emit("notification:new", payload));
  }

  try {
    const recipient = await User.findById(recipientId)
      .select("fcmToken role")
      .lean();

    if (recipient?.fcmToken) {
      const safeData = type === 'message' ? chatPushData(data) : data;
      const pushMessage = type === 'message' ? 'New message' : message;
      const pushData = {
        type: data?.type || notificationTypeToPushType[type] || String(type).toUpperCase(),
        notificationId: String(notification._id),
        recipientId: String(recipientId),
        recipientRole: recipient.role || "",
        title,
        ...safeData,
        body: pushMessage,
      };

      await sendPushNotification({
        token: recipient.fcmToken,
        title,
        body: pushMessage,
        data: pushData,
      });
    }
  } catch (error) {
    console.error("Push delivery failed:", error.message);
  }

  return notification;
};

// Notifications must never make the main message/payment/booking request fail.
export const createNotificationSafely = async ({
  recipientId,
  actorId = null,
  type = 'system',
  title,
  message,
  data = {},
  actionUrl = '',
  pushDataOnly = false,
  pushType = null,
}) => {
  try {
    if (!recipientId || !title || !message) return null;

    const isCallNotification = type === 'call';
    const activeSessions = isCallNotification
      ? await Session.find({ userId: recipientId, isActive: true }).select('_id').lean()
      : null;
    // Never persist/send a call notification for a logged-out account.
    if (isCallNotification && !activeSessions.length) return null;

    const isCounselorOnline = (pushType || data?.type) === 'COUNSELOR_ONLINE';
    const isStillSubscribed = async () => !isCounselorOnline || Boolean(
      data?.counselorId && await CounselorOnlineSubscription.exists({
        userId: recipientId,
        counselorId: data.counselorId,
      }),
    );
    // Recheck the exact pair, including notifications queued before bell OFF.
    if (!await isStillSubscribed()) return null;

    const notification = await Notification.create({
      recipientId,
      actorId: actorId || null,
      type,
      title,
      message,
      data,
      actionUrl,
    });

    const notificationPayload = notification.toObject();
    if (global.io) {
      const recipient = String(recipientId);
      [
        `user_${recipient}`,
        `counsellor_${recipient}`,
        `counselor_${recipient}`,
      ].forEach((room) => global.io.to(room).emit('notification:new', notificationPayload));
    }

    try {
      let registeredTokens = [];
      try {
        registeredTokens = await NotificationToken.find({
          userId: recipientId,
          active: true,
          ...(isCallNotification
            ? { sessionId: { $in: activeSessions.map((session) => session._id) } }
            : {}),
        }).select('token sessionId').lean();
      } catch (error) {
        console.warn('FCM token lookup failed; using user token:', error.message);
      }
      const tokens = new Map(registeredTokens
        .filter((entry) => entry.token)
        .map((entry) => [entry.token, entry.sessionId ? String(entry.sessionId) : null]));
      if (tokens.size === 0 && !isCallNotification) {
        const recipient = await User.findById(recipientId).select('fcmToken').lean();
        if (recipient?.fcmToken) {
          const owner = await NotificationToken.findOne({ token: recipient.fcmToken })
            .select('userId active').lean();
          if (!owner || (owner.active && String(owner.userId) === String(recipientId))) {
            tokens.set(recipient.fcmToken, null);
          }
        }
      }

      // One expired device must not stop delivery to the user's other devices.
      await Promise.all([...tokens.entries()].map(async ([token, tokenSessionId]) => {
        try {
          if (!await isStillSubscribed()) return;
          if (isCallNotification && (!tokenSessionId || !await Session.exists({
            _id: tokenSessionId,
            userId: recipientId,
            isActive: true,
          }))) return;
          const safeData = type === 'message' ? chatPushData(data) : data;
          const pushMessage = type === 'message' ? 'New message' : message;
          await sendPushNotification({
            token,
            title,
            body: pushMessage,
            dataOnly: pushDataOnly,
            data: {
              ...safeData,
              notificationId: notification._id,
              type: pushType || data?.type || notificationTypeToPushType[type] || type,
              title,
              body: pushMessage,
              actionUrl,
            },
          });
        } catch (error) {
          if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(error.code)) {
            await NotificationToken.updateOne({ token, userId: recipientId }, { $set: { active: false } });
            await User.updateOne({ _id: recipientId, fcmToken: token }, { $unset: { fcmToken: '' } });
          }
          console.error('Push delivery failed for a device:', error.message);
        }
      }));
    } catch (pushError) {
      console.error('Push delivery failed:', pushError.message);
    }

    return notification;
  } catch (error) {
    console.error('Notification creation failed:', error.message);
    return null;
  }
};
