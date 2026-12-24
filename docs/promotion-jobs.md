# Promotion delivery

`POST /api/admin/notifications/promotion` validates the request and saves a job before returning HTTP 202. Its `data.jobId` and `data.status` identify an accepted request; they do not indicate completed delivery.

Use `GET /api/admin/notifications/promotion/:id` with an admin token to read `queued`, `processing`, `completed`, or `failed`, together with `deliveredCount` and `failedCount`. An admin client should show queued/processing as pending and report completion or failure only after checking this endpoint.

The backend worker processes queued jobs after the database is ready. Jobs interrupted during delivery are not automatically resent, because some recipients may already have received them. A processing job older than two hours is marked failed for investigation. Push delivery errors are handled by the existing notification service, so the counts describe notification saves, not confirmed device delivery.
