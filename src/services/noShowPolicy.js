const DAY = 24 * 60 * 60 * 1000;
const timestamp = value => value == null || value === '' ? NaN : new Date(value).getTime();
const scheduledTimestamp = (date, time) => {
  const day = typeof date === 'string' ? date.slice(0, 10) : date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
  const match = String(time || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !match) return NaN;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] || 0);
  if (minute > 59 || second > 59 || hour > (match[4] ? 12 : 23) || (match[4] && hour < 1)) return NaN;
  if (match[4]) hour = hour % 12 + (match[4].toUpperCase() === 'PM' ? 12 : 0);
  return timestamp(`${day}T${String(hour).padStart(2, '0')}:${match[2]}:${String(second).padStart(2, '0')}+05:30`);
};

// Original scheduled time, or booking time for an unscheduled emergency.
export const getNoShowCancellationDeadline = appointment => {
  let start;
  if (appointment.priority === 'emergency' && !appointment.appointment_time) {
    start = timestamp(appointment.createdAt || appointment.created_at || appointment.date);
  } else if (appointment.appointment_date && appointment.appointment_time) {
    start = scheduledTimestamp(appointment.appointment_date, appointment.appointment_time);
    if (!Number.isFinite(start)) start = timestamp(appointment.date);
  } else start = timestamp(appointment.date);
  return Number.isFinite(start) ? new Date(start + DAY) : null;
};
