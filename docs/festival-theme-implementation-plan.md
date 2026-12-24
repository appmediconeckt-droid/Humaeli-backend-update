# Festival theme implementation plan

This project uses the custom Mongoose-compatible MySQL driver, not MongoDB. The mobile app source is not present in this workspace. The existing prescription feature stores a festival theme identifier and serves an issued PDF; it must remain compatible with existing records and files.

1. Define the authorization boundary for the existing owner account versus ordinary admin accounts. Protect all management routes and audit every change.
2. Add a versioned MySQL-backed theme model with strict validation, draft/publish lifecycle, bounded schedules, priority, platform/role/locale targeting, and safe image storage. Keep published versions immutable so edits cannot change an issued prescription.
3. Expose an allowlisted public effective-theme response and authenticated management endpoints. Validate supported contexts, use absolute timestamps, and make expiry and conflict resolution server-side. Do not expose draft or administrative data.
4. Build the super-admin management interface with previews, assets including the festival logo, targeting, scheduling, and independent section switches. Preview must use unsaved form state only.
5. Add a web provider that refreshes on resume and periodically, expires cached themes locally, and decorates only explicitly enabled non-clinical sections. Provide a user opt-out and default logo fallback.
6. Define a mobile integration contract and implement the React Native provider in the mobile repositories when available. Existing installed apps cannot consume a new API without an initial compatible release.
7. Integrate prescription decorations outside clinical content. Snapshot the exact theme at issuance, preserve existing PDFs and records, and test preview, printing, QR and signatures before enabling the feature.
8. Verify access control, schedules and overlaps, locale targeting, asset validation, cache expiry, existing clinical and payment workflows, print output, and actual Android/iOS devices. Document migration, deployment and rollback.

The standalone selection helper is a foundation only; it is not connected to an API or user interface and is not a deployed feature.
