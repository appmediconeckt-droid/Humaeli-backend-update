export const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;

export function isSessionExpired(session, now = Date.now()) {
  const last = session?.lastActivityAt || session?.createdAt;
  const timestamp = last ? new Date(last).getTime() : NaN;
  return !Number.isFinite(timestamp) || now - timestamp >= SESSION_IDLE_MS;
}
