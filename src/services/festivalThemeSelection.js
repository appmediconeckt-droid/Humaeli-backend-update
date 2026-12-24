// Shared, deterministic selection logic. All dates are absolute instants; the
// configured time zone is used by the management UI when entering a schedule.
const PLATFORMS = new Set(['web', 'android', 'ios']);
const ROLES = new Set(['public', 'user', 'doctor', 'consultant', 'receptionist', 'staff', 'admin', 'super_admin']);

function targetsContext(theme, context) {
  if (!PLATFORMS.has(context?.platform) || !ROLES.has(context?.role)) return false;
  const country = String(context.country || '').toUpperCase();
  const region = String(context.region || '').toLowerCase();
  const language = String(context.language || '').toLowerCase();
  const matches = (values, value, normalize) => !values?.length || Boolean(value && values.some(item => normalize(item) === value));
  return theme.status === 'published' && theme.platforms?.includes(context.platform) &&
    theme.roles?.includes(context.role) && matches(theme.countries, country, value => String(value).toUpperCase()) &&
    matches(theme.regions, region, value => String(value).toLowerCase()) &&
    matches(theme.languages, language, value => String(value).toLowerCase());
}

export function festivalThemeStatus(theme, now = new Date()) {
  if (theme.status !== 'published') return theme.status;
  const instant = new Date(now).getTime(), start = new Date(theme.startAt).getTime(), end = new Date(theme.endAt).getTime();
  if (![instant, start, end].every(Number.isFinite) || end <= start) return 'invalid';
  if (instant < start) return 'scheduled';
  return instant < end ? 'active' : 'expired';
}

export function selectFestivalTheme(themes, context, now = new Date()) {
  const instant = new Date(now).getTime();
  if (!Number.isFinite(instant)) return null;
  return themes.filter(theme => {
    const start = new Date(theme.startAt).getTime();
    const end = new Date(theme.endAt).getTime();
    return targetsContext(theme, context) && Number.isFinite(start) && Number.isFinite(end) &&
      start <= instant && instant < end;
  }).sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) ||
    new Date(b.startAt).getTime() - new Date(a.startAt).getTime() ||
    String(a.id || a._id || '').localeCompare(String(b.id || b._id || '')))[0] || null;
}

export function nextFestivalThemeChange(themes, context, now = new Date()) {
  const instant = new Date(now).getTime();
  if (!Number.isFinite(instant)) return null;
  let next = Infinity;
  for (const theme of themes) {
    if (!targetsContext(theme, context)) continue;
    const start = new Date(theme.startAt).getTime(), end = new Date(theme.endAt).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (start > instant) next = Math.min(next, start);
    if (end > instant) next = Math.min(next, end);
  }
  return Number.isFinite(next) ? new Date(next).toISOString() : null;
}
