# Proposed DataVault API v1

The frontend uses service.js as the single boundary. The backend agent should either implement this contract or agree on changes and update the adapter. This is a proposal, not an existing deployed API.

## Transport and access

Use HTTPS, authenticated user-scoped requests, secure HttpOnly cookies (or adapt the adapter to a secure alternative), strict CORS with explicit frontend origin, CSRF defenses for cookie-authenticated mutations, rate limits, request size limits, and server-side validation. Never trust filenames, IDs, MIME types or client-reported sizes. Sanitize filenames and enforce storage quotas. Never log passwords or file content.

Base URL: /api/v1. Errors use an appropriate non-2xx status and JSON { "message": "Safe human-readable error" }. A failed operation must not be reported as success. The frontend currently expects completed mutation responses; long-running jobs require a job/polling contract and a corresponding UI adapter.

## Endpoints

| Method | Path | Request | Response |
|---|---|---|---|
| GET | /workspace | none | Workspace |
| POST | /auth/register | name, email, password | authenticated session result |
| POST | /auth/login | email, password | authenticated session result |
| POST | /auth/logout | none | 204 |
| POST | /files | multipart form field files (repeated) | Workspace |
| GET | /files/:id/download | none | binary file |
| DELETE | /files/:id | none | Workspace |
| POST | /backups | name, type | Workspace |
| POST | /backups/:id/verify | none | Workspace |
| POST | /backups/:id/restore | none | Workspace |
| DELETE | /backups/:id | none | Workspace |
| PATCH | /settings | partial settings: rpo, rto, frequency, retentionDays, encrypt, alerts | Workspace |

## Workspace payload

```json
{
  "files": [{"id":"f1","name":"sample.txt","size":12,"type":"text/plain","at":"2026-12-03T00:00:00Z","hash":"sha256-hex"}],
  "backups": [{"id":"b1","name":"First recovery point","type":"full","baseId":null,"at":"2026-12-03T00:00:00Z","size":12,"count":1,"changed":1,"verified":false}],
  "activity": [{"id":"a1","at":"2026-12-03T00:00:00Z","title":"Backup created","detail":"First recovery point"}],
  "settings": {"rpo":24,"rto":2,"frequency":"manual","offsite":false,"retentionDays":30,"encrypt":true,"alerts":true},
  "profile": {"name":"Example"}
}
```

All IDs are opaque strings. Sizes are bytes; timestamps ISO 8601. Backups and activity are newest first. type is full, incremental or differential. count is total files at the recovery point; changed is files copied; size is logical payload size. verified means the reconstructed payload has passed integrity verification, not a complete independent restore test. offsite is configured status, not proof of 3-2-1 compliance. RPO/RTO are target hours, not measured performance.

## Backup semantics

Full copies all current files. Incremental compares with the previous recovery point. Differential compares with the latest full point. Track changes and removals; reconstruct the exact selected file set. Block deletion of required ancestors. Preserve source files if restore fails, validate integrity before switching, and make restore atomic. Require authorization for every operation. Enforce retention locks in storage, not just UI. Encrypt data and manage keys securely. Test restores separately from hashes.

## Future contracts

Before claiming production readiness, agree on asynchronous jobs/progress, actual storage destination inventory, retention policies and lock enforcement, scheduler state, recovery test records, audit trail pagination, security alert feeds, account recovery, and multi-device/client ingestion. The browser cannot silently back up arbitrary device directories or restore an operating system; a native client would be required for those features.

Protection preferences retentionDays, encrypt and alerts express requested policy, not evidence of actual enforcement. The server must not imply that saving a preference retroactively encrypts, locks or monitors existing backups. Expose separately verified policy state before indicating protection is enabled.

## Implemented transport for the single-instance backend

The connected adapter uses JSON `{ "accessToken": "...", "tokenType": "Bearer", "expiresIn": 3600 }` from login and registration. It sends `Authorization: Bearer` and omits browser credentials. Tokens are held in tab-scoped sessionStorage to survive reloads, not in localStorage or URLs. The server enforces expiration and revocation; logout and authenticated HTTP 401 responses clear the stored token. This storage is accessible to same-origin JavaScript. The canonical Vercel production origin uses the configured Oracle API; other origins remain local previews; the Oracle backend can serve the same UI with its same-origin configuration. There is no silent fallback to preview after a connected error.

Responses include `storage` (workspace-owned encrypted bytes, instance-wide available bytes and limits) and `schedule.nextAt` for server-managed backup cadence. Encryption is required; the server rejects settings trying to disable it. Retention lock and alert preferences do not imply those controls are configured. See [the backend README](backend/README.md) for actual implemented capabilities.
