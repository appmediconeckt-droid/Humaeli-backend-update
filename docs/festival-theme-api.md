# Festival themes API

Base URL: the backend origin, followed by `/api/festival-themes`. The active endpoint is public; management requires `Authorization: Bearer <superadmin-token>`. The configured `ADMIN_EMAIL` owner is the superadmin; database admin accounts cannot manage themes. Image upload requires the existing Cloudinary credentials.

## Public endpoint

`GET /api/festival-themes/active?platform=ios&role=user&country=IN&region=Delhi&language=hi`

`platform` is required: `web`, `android`, or `ios`. `role` is required: `public`, `user`, `doctor`, `consultant`, `receptionist`, `staff`, `admin`, or `super_admin`. Country, region and language are optional; a theme restricted by one of these is not returned unless that value matches. Clients should send their existing saved preferences, never request location permission for this feature. When multiple themes match, the highest priority wins, followed by latest start and then ID.

Response: `{ "success": true, "theme": null, "serverTime": "2026-12-22T12:00:00.000Z" }`, or `theme` contains `id`, `version`, `name`, `festival`, `greetingTitle`, `greetingDescription`, `platforms`, `roles`, `sections`, `colors`, `assets`, `startAt`, `endAt`, `timezone`, and `publishedAt`. `assets.logo` is the optional festival logo. Restore the built-in logo if absent, no theme matches, or the theme has expired. Use `serverTime` to account for device clock differences. Never execute remote code. Refetch on app launch/resume and periodically; do not apply cached themes past `endAt`. Existing apps need an initial update to consume this endpoint.

Preset images use relative paths such as `/api/festival-assets/logos/christmas.png`. Mobile and web clients must resolve those paths against the backend origin (for example, `https://api.example.com/api/festival-assets/logos/christmas.png`). Uploaded images remain absolute Cloudinary HTTPS URLs. Do not resolve relative image paths against the frontend origin when it differs from the backend origin.

The active response also includes `nextChangeAt`, the next matching published schedule boundary, or `null` when there is none. Clients should refresh at this time and must independently remove a cached theme at `endAt` using the server time returned with the response, including after the app resumes. Another matching theme can become active at a boundary based on priority.

## Management endpoints

- `GET /api/festival-themes`: list themes. `effectiveStatus` is calculated as `scheduled`, `active`, or `expired` for published themes; the underlying publication status is retained for management.
- `POST /api/festival-themes`: create a draft.
- `GET /api/festival-themes/:id`: fetch one theme.
- `PATCH /api/festival-themes/:id`: update a draft or inactive theme.
- `DELETE /api/festival-themes/:id`: delete a draft or inactive theme.
- `POST /api/festival-themes/:id/publish`, `/activate`, `/deactivate`, `/duplicate`: change lifecycle or duplicate as draft.
- `POST /api/festival-themes/assets`: multipart field `file` with PNG, JPEG or WebP up to 5 MB; response includes `url`.

Create example:

```json
{
  "name": "Christmas 2026", "festival": "Christmas",
  "greetingTitle": "Happy Christmas", "greetingDescription": "Wishing you a peaceful holiday season.",
  "platforms": ["web", "android", "ios"], "roles": ["public", "user", "doctor"],
  "countries": [], "regions": [], "languages": [],
  "sections": {"header": true, "banner": true},
  "colors": {"primary": "#087f70"}, "assets": {},
  "startAt": "2026-12-24T00:00:00.000Z", "endAt": "2026-12-27T00:00:00.000Z",
  "timezone": "Asia/Kolkata", "priority": 10
}
```

Dates are absolute timestamps: the selected time zone is metadata, not a server-side conversion of a wall time. Start is inclusive, end exclusive. Publishing schedules future themes automatically and the active endpoint stops returning a theme at its end. An existing theme must be deactivated before editing or deleting. A publish does not force existing clients to refresh.

## Deployment and limitations

The Mongoose-compatible MySQL driver creates the `festivalthemes` table during normal schema initialization; deploy backend code and restart before using the admin interface. Roll back by deploying the previous backend and frontend; the table remains for recovery. No existing prescription records are migrated.

This API and admin editor do not themselves implement website/mobile rendering, popup frequency, real-time updates, per-role section settings, or prescription/PDF snapshots. Published assets can be used by clients only after they integrate the endpoint. Test images with configured Cloudinary and verify the UI on target devices before production use.
