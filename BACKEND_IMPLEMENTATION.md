<!-- Historical implementation brief. Frontend source now lives at the repository root; the deployed Oracle frontend directory is unchanged. See README.md for current commands. -->
# DataVault — Backend implementation blueprint
## 1. Assignment and scope
You are the backend implementation agent. Build a genuine, secure, file-level backup and recovery platform for personal computing. The frontend already exists under frontend/ and is independently hosted on Vercel. Do not redesign it or reimplement it. Read frontend/API-CONTRACT.md, frontend/service.js, frontend/config.js, frontend/pages.js, frontend/app.js and frontend/README.md before writing code. Inspect the current repository and reconcile any changes made since this document. Preserve the existing user-facing design and motion. Coordinate necessary adapter/UI state changes with the frontend owner, documenting every contract change. Do not enable CI or create GitHub Actions unless the owner explicitly asks. Use meaningful, incremental commits, push working changes regularly, and do not fabricate test results. The owner has a daily commit goal; quality and coherent changes take priority over quantity.

The backend must own authentication, user isolation, real file storage and backup engine, recovery, integrity checks, storage policy, scheduling, auditing and threat analysis. A normal browser cannot silently access a whole filesystem, run when closed, monitor arbitrary device files, or perform operating-system/bare-metal recovery. Scope v1 to user-selected files in the managed library. An optional native agent is a later separate project; never label file restore as bare-metal or true instant VM recovery. Do not claim immutable storage, off-site protection, AI, encryption, verification or compliance unless implemented and demonstrated.

## 2. Recommended architecture
Use Python 3 (supported stable version available on the target host), FastAPI, Pydantic, SQLAlchemy 2, Alembic, PostgreSQL, a durable PostgreSQL-backed job queue and a separate worker process, a separate scheduler or leader-elected scheduler, and OCI Object Storage for a verified secondary copy where feasible. Use the official OCI SDK for provider-specific retention and storage operations. A local filesystem storage adapter on a dedicated private directory or attached volume can serve as primary storage; keep PostgreSQL metadata separate from payloads. Object storage should be private, not public. Use Caddy as TLS reverse proxy, systemd for supervised processes, and a Python virtualenv. No Redis or Kubernetes is mandatory; add external infrastructure only when justified. Prefer a modular monolith with clear service boundaries to minimize resource use on the existing Oracle Cloud backend server. Pin reviewed dependency versions in a lockfile. Check available CPU, RAM, disk, supported Python/PostgreSQL versions, OS, existing reverse proxy and service ports before installing; do not disrupt other hosted projects.

```text
Vercel static frontend
  | HTTPS (direct API upload/download, not Vercel body proxy)
Oracle VM: Caddy -> FastAPI /api/v1 -> PostgreSQL
                       | durable jobs + transactional outbox
                 worker / scheduler (systemd)
                       | storage abstraction
                 primary encrypted blobs + manifests
                       | verified replication
                 independent remote object storage / offline export
```

Do not assume that two directories on one VM or OCI buckets in the same failure domain satisfy 3-2-1. Distinguish logical backups, physical storage, independence of locations and credentials, and tested restoration. Prefer independent off-site storage/failure domain; report limitations if no independent destination is configured. Protect the database/manifests and encryption keys as well as the file payloads; payloads alone cannot recover the service.

## 3. Repository layout
```text
Datavault/
  BACKEND_IMPLEMENTATION.md
  frontend/                      # existing, preserve
  backend/
    pyproject.toml               # pinned project/dependencies + dev groups
    lockfile                     # choose and document actual lock tool
    .env.example                 # placeholders only
    .gitignore
    README.md
    alembic.ini
    migrations/
    app/
      main.py                    # app lifecycle, routers, CORS, errors
      config.py                  # typed settings, production validation
      db.py                      # sessions/transactions
      api/
        dependencies.py          # auth, tenant scope, request limits
        v1/
          auth.py
          workspace.py
          files.py
          backups.py
          recovery.py
          jobs.py
          settings.py
          destinations.py
          protection.py
          activity.py
          health.py
      models/                    # SQLAlchemy database entities
      schemas/                   # public Pydantic request/response models
      repositories/              # tenant-scoped data access
      services/
        auth.py
        files.py
        snapshots.py
        recovery.py
        integrity.py
        encryption.py
        retention.py
        replication.py
        scheduling.py
        threats.py
        audit.py
        jobs.py
      storage/
        base.py                  # interface: put/get/head/delete/verify/retention
        filesystem.py
        oci.py
      workers/
        runner.py
        scheduler.py
      security/
        passwords.py
        tokens.py
        keys.py
        validation.py
      observability/
        logging.py
        metrics.py
    tests/
      unit/
      integration/
      api/
      fixtures/
    deploy/
      systemd/
      Caddyfile.example
      provisioning.md
      disaster-recovery.md
      runbook.md
```
Adapt names where needed, but keep boundaries. Do not commit runtime data, private keys, passwords, tokens, OCI config credentials or database dumps. All deployment secrets go into restricted host config or a secret manager.

## 4. Data model
Use UUID primary keys (opaque strings in API), UTC timestamptz, bigint byte sizes, constraints, explicit indexes on owner_id and ordering keys. All user-owned tables must enforce ownership through scoped queries, and cross-table references must prevent cross-user associations. Consider PostgreSQL RLS as defense in depth after testing service-role access. Use versioned schema migrations, not auto-create in production.

- users: id, unique normalized email, display_name, password_hash (Argon2id), active, verified_at, created_at, updated_at. Session/refresh records store only token digests, expiry, rotation/revocation state, optional device metadata.
- workspaces: id, owner_id, generation, quota_bytes, created_at. Start one per user; generation supports atomic snapshot/restore.
- files: id, workspace_id, normalized logical path, current version_id, created_at, updated_at, deleted_at. Unique active logical path within workspace. Current frontend uploads flat names; use safe logical paths, not operating-system paths.
- file_versions: id, workspace_id, file_id, blob_id, original display name, size, MIME, plaintext SHA-256, creation timestamp. Versions referenced by manifests are never mutated; replacement creates new version.
- blobs: id, workspace_id, plaintext digest, size, ciphertext size, storage key, encryption metadata/key version, state, created_at. Per-workspace deduplication only; avoid cross-tenant existence leaks. Store wrapped data key and algorithm/nonce metadata, never plaintext keys. Garbage collect only unreferenced blobs after retention checks and grace period. No blind refcount deletes.
- backup_points: id, workspace_id, name, method enum(full, incremental, differential), base_id nullable, source_generation, created_at, completed_at, logical_payload_bytes, total_file_count, changed_file_count, state(pending,running,complete,failed,deleted), integrity_state, verified_at, manifest digest, optional retention deadline. Only complete points appear as usable.
- backup_entries: backup_id, workspace_id, logical path, operation(upsert/delete), file_version_id nullable, unique path within point. Tombstones represent deleted source paths.
- destinations: id, workspace_id or platform-managed scope, type, provider, region/failure domain, credential reference (not credential value), configured/verified status, capacity and last check. Distinguish logical from actual copy.
- replicas: blob/manifest reference, destination_id, state, remote object/version id, checksum, actual retention state, last verified_at. Unique destination/object/version association.
- jobs: id, workspace_id, type, idempotency_key, state, progress counts/bytes, attempts, max_attempts, lease_owner, lease_expires_at, next_run_at, timestamps, error_code/safe_message, result reference. Durable, restart-safe.
- settings: workspace_id, rpo_hours, rto_hours, preferred_frequency, requested_retention_days, requested_encryption, requested_alerts, schedule timezone and enabled status. Separate applied/verified policies. Default encryption on; do not permit plaintext storage just because a UI preference is unchecked.
- schedules: workspace_id, method, cadence, timezone, next_run_at, enabled, last_run/job id, uniqueness of scheduled occurrence; periodic full policy and chain bounds.
- restore_tests: backup_id, destination_id, job_id, result, checked files/bytes, actual duration, error counts, performed_at, evidence reference.
- security_events: workspace_id, signal, severity, evidence metadata, status(open/acknowledged/resolved), created_at; never store file contents in alerts.
- audit_events: workspace_id, actor_id, action, resource_type/id, request_id, safe summary, timestamp, result. Append-only service permissions where possible, not presented as immutable unless enforced.
- outbox: event id, type, payload, delivery state, next attempt for replication/notifications.

## 5. Authentication and frontend integration
Current adapter uses credentialed fetch with cookie sessions and no CSRF header. Vercel and a different Oracle API domain are cross-site; modern browsers can block third-party cookies. Do not assume SameSite=None cookies will work universally. Choose and document one of the following:
A. Production custom domains on the same registrable site (e.g. app.example.com and api.example.com), HTTPS, secure HttpOnly host-only session cookies, explicit allowed origins, CSRF token/header on mutations and Origin validation; coordinate adapter changes.
B. Initial deployment with Vercel domain and separate Oracle HTTPS domain: short-lived opaque or signed access token held in frontend memory, sent as Authorization: Bearer, no persistent token in localStorage, no credentials mode for bearer requests; authenticated reload may require sign-in again until a secure same-site refresh mechanism is available. Revoke sessions/logout server-side. If adding refresh, rotate, detect reuse, revoke family, and avoid third-party-cookie assumptions. Coordinate changes to frontend/service.js before production activation. Do not pass session secrets in URLs.
Use Argon2id with appropriate parameters, normalized email uniqueness, rate limiting, generic login errors, strong password policy, secure registration/login/logout, email verification and password reset through a configured mail provider (single-use hashed tokens, short expiry). Do not claim mail delivery until provider configured and tested. Authorize every object access; unknown/other-user resource IDs return safe not-found responses. Deny insecure production config at startup. Do not log secrets or raw file contents. Avoid wildcard CORS with credentials. Explicitly validate trusted Origins for browser auth/mutations, configure preflight for methods/headers, and test frontend domain from an actual browser. Add security headers, HTTPS only, no public database or storage access.

## 6. Existing API compatibility — /api/v1
The existing frontend expects the following endpoints. See frontend/API-CONTRACT.md for exact current shape and service.js for request behavior. Keep existing fields and their meanings; additive fields are safe only if adapter handles them. Return JSON with camelCase public fields, snake_case internally if preferred.

| Method | Path | Payload / result |
|---|---|---|
| GET | /workspace | Workspace |
| POST | /auth/register | name,email,password -> authenticated session JSON |
| POST | /auth/login | email,password -> authenticated session JSON |
| POST | /auth/logout | revoke session -> 204 |
| POST | /files | multipart repeated files -> Workspace after completed upload |
| GET | /files/:id/download | authenticated binary, safe Content-Disposition |
| DELETE | /files/:id | remove source reference only -> Workspace |
| POST | /backups | name,type(full/incremental/differential) -> Workspace for completed job, or agreed job envelope |
| POST | /backups/:id/verify | Workspace or agreed job envelope |
| POST | /backups/:id/restore | Workspace or agreed job envelope |
| DELETE | /backups/:id | safe deletion or conflict -> Workspace |
| PATCH | /settings | partial rpo,rto,frequency,retentionDays,encrypt,alerts -> Workspace |

Workspace example (illustrative, never seed fake production statistics):
```json
{
  "files": [{"id":"uuid","name":"notes.txt","size":12,"type":"text/plain","at":"2026-12-03T10:00:00Z","hash":"64 lowercase hex characters"}],
  "backups": [{"id":"uuid","name":"Initial","type":"full","baseId":null,"at":"2026-12-03T10:00:00Z","size":12,"count":1,"changed":1,"verified":false}],
  "activity": [{"id":"uuid","at":"2026-12-03T10:00:00Z","title":"Backup created","detail":"Initial"}],
  "settings": {"rpo":24,"rto":2,"frequency":"manual","offsite":false,"retentionDays":30,"encrypt":true,"alerts":true},
  "profile": {"name":"User"}
}
```
Newest-first backups/activity. size means logical copied payload bytes, count total files in reconstructed point, changed upserts, baseId previous/full dependency, verified successful hash verification (not proof of disaster recovery). offsite means configured status only; separate verified state. Return error JSON {"message":"Safe human-readable message","code":"STABLE_CODE","requestId":"..."}; proper 400/401/403/404/409/413/422/429/503 etc. FastAPI validation errors should be normalized to this shape. Do not return HTML error bodies from API. Never send storage credentials or key material.

## 7. Jobs and extended API (coordinate adapter)
Large uploads, backup, restore, verify, replication and tests may take longer than a request. Do not mark complete early. For async mutations return HTTP 202 {"jobId":"uuid","status":"queued"} and Location header; GET /jobs/:id returns state, completed/total counts/bytes, safe error, result reference, timestamps. Once succeeded fetch /workspace. A failed job must display real failure; no silent fallback to local preview. Add frontend polling (backoff, cancellation of polling on navigation, timeout/resume, reload persistence, 401 handling) as a coordinated integration change. The current adapter expects synchronous Workspace responses; do not silently send 202 and let current UI show success. Keep the preview separate and explicitly labelled. For small synchronous operations return actual final Workspace. Use Idempotency-Key for retryable mutations, unique per workspace/operation; reject same key with different parameters. Add pagination/cursors to lists and update UI for larger libraries.

Additional routes: GET /jobs, GET /jobs/:id, POST /jobs/:id/cancel (only cancellable stages), GET /backups/:id/manifest (paginated), GET /backups/:id/dependencies, POST /backups/:id/restore-test, GET /restore-tests, GET/POST/PATCH /destinations (credentials configured server-side, not exposed), POST /destinations/:id/verify, GET /protection/status, GET /security/events, POST /security/events/:id/acknowledge, GET/PATCH /schedules, GET /activity with pagination, GET /auth/me, POST /auth/forgot-password, POST /auth/reset-password, GET /health/live and /health/ready (minimal responses). Expose OpenAPI schema without exposing secrets; restrict interactive docs if appropriate. Treat these as agreed v1 extensions, not currently implemented UI. Keep backend README updated with exact implemented route/status details.

## 8. File ingestion
Authenticate, authorize, check quota and request limits before and during streaming. Reject malformed paths, traversal, control characters, excessive names, oversized files, unsafe symlinks and unsupported types if policy requires. Treat upload filename/MIME as untrusted. Generate storage keys independent of client names. Stream to isolated staging, calculate SHA-256 server-side, validate actual size, encrypt and persist blob, verify write, then atomically publish metadata. Never load arbitrary large files fully into RAM. For multipart batches define atomic behavior (preferred all-or-nothing within quota) and clean up staging on failure. For large uploads later use multipart/resumable upload with signed short-lived scoped permissions and finalization/validation. Duplicate name replaces current pointer, creates new version, keeps references held by snapshots. Use per-workspace deduplication, not global cross-tenant hash lookup. Reject or quarantine malware if scanner configured; document what is not scanned. Download only authorized object, stream with safe attachment headers, support range if implemented and validated. Never render user HTML inline.

## 9. Backup engine
A snapshot captures a consistent committed source generation. Use transaction/locking or immutable generation references to prevent mixed versions while uploads/restore occur. Snapshot manifests must be independently recoverable, signed/authenticated or verified against trusted digests, versioned, and replicated with payloads.
1. Full: baseId null; manifest has every current path -> immutable file version. Logical payload bytes sum all files.
2. Incremental: baseId latest completed compatible recovery point, not merely most recent job; compare current path + digest + required metadata to fully reconstructed previous state; upsert changed/new files, tombstone removed paths. Require an existing full ancestor.
3. Differential: baseId latest completed full point; compare against that full state, upserts/tombstones represent all differences since full.
4. Reconstruction: resolve ancestors iteratively with cycle/missing-parent detection, bounded chain length, owner validation, apply ordered upserts/removals to materialize exact path/version map. A later full resets dependency. Prevent deletion of required ancestors or retained points. Never silently ignore missing data.
5. Write pending manifest and required references, verify storage existence/integrity, publish point only after successful transaction. Mark failed jobs with safe error and cleanup orphan staging later. Track logical bytes separately from physical bytes (dedup/encryption overhead/replica count). Never pretend physical savings based solely on logical model. Protect against races with restore, delete, replication, garbage collection. Use periodic full points and bounded chain lengths; provide retention-aware chain pruning only after proving no descendant depends on the deleted point. A scheduled job uses explicit policy and idempotency.
6. Keep all source versions referenced by a point; retention locks may require keeping otherwise-deleted objects. A backup can contain zero files if existing library was deleted, but never represent an absent full ancestor as successful.

## 10. Recovery and integrity
Restore preview should expose selected point, exact resulting file set and current changes to be replaced. Existing UI warns that restore replaces the current library; server must enforce authorization and serialize mutation. Resolve manifest, fetch/decrypt every required object, verify digest and size, stage restored references/files, and atomically switch library generation in a transaction only after all checks pass. On failure leave current library untouched; clean staging and preserve audit evidence. Preserve existing recovery points. Offer optional non-destructive export/selective restore in extension; safe ZIP generation with path validation and limits. No OS recovery claim.
Verify all reconstructed files against recorded server-side SHA-256 plus authenticated encryption verification; record timestamp, count, bytes and errors. Clear or downgrade verified status when known corruption or storage changes invalidate it. A restore test actually reconstructs from chosen destination into isolated staging, verifies files, records duration and errors, removes test staging safely. A hash check alone is not a restore test. Record observed recovery duration and actual recoverable point time; compare against configured RPO/RTO targets, not fabricated values. RPO is time loss tolerance, RTO downtime tolerance. Label measured job durations and limitations accurately.

## 11. Protection, storage and retention
Encrypt in transit via TLS. At rest, use audited AEAD such as AES-256-GCM via a reviewed library, per-blob random data key and unique nonce (use a vetted streaming/chunked authenticated format for large files with authenticated metadata and distinct nonce per chunk). Wrap DEKs using protected key-encryption key or managed KMS; document key rotation, key recovery and encryption metadata format. Never invent crypto or reuse nonce. Store keys separately from data and ensure authorized recovery after VM loss. Hash plaintext for integrity/dedup within workspace; authenticated ciphertext verification plus hash on recovery. Encryption setting is requested preference, not proof; enforce minimum encryption for production.
OCI object retention: use actual provider-supported retention/immutability configuration and permissions; verify the feature, policy mode, retention deadline, object/version semantics and scope with the provider documentation and a controlled test before claiming WORM. Never lock the production bucket irreversibly as a test; get owner approval before irreversible retention or charges. A DB boolean is not WORM; deny application deletes as an extra layer, not substitute. Never shorten enforced retention, delete protected objects or bypass provider controls. Provide verified/unsupported/error states, last verification and policy expiry. Offline export is only offline once user disconnects it; do not call an online folder air-gapped.
3-2-1-1-0 status must derive from actual independent copies, media/failure-domain evidence, separate off-site copy, enforced immutable/offline copy, and successful recent restore tests with zero errors. Track evidence timestamps and configuration vs verification separately. Replicate encrypted blobs, manifests, metadata backups and key recovery plan to independent destination; use least privilege credentials, bounded retries, checksum verification, replication lag and failure alerts. Do not report off-site coverage if some objects/manifest are missing. Never claim separate fault domain just because directories or buckets differ. Physical usage, logical copied bytes and quota have separate metrics. Provide useful status if infrastructure cannot support complete strategy.

## 12. Scheduling, threat detection and audit
Use durable job records and a worker leasing jobs transactionally (e.g. SELECT FOR UPDATE SKIP LOCKED); heartbeat leases, recover expired claims, bounded retries with exponential backoff/jitter, idempotent processing and cooperative cancellation before publication. Do not spawn fragile background tasks in an HTTP request for essential operations. Scheduler computes next occurrences in UTC from configured timezone and cadence; avoid duplicate execution on restarts/overlap, decide missed-run policy, serialize per-workspace backup operations, periodic full after configured chain limit. Only schedule files already managed by the server; browser device changes require user uploads or future native client. Expose active vs requested schedule, next run, last success, error status and RPO breach.
Start with explainable anomaly detection on authorized workspace ingestion events (unusual change/deletion volume, extension change rate, entropy shift if appropriate, baseline and threshold). Do not inspect unrelated device data or send file content to external AI services. Log signal evidence and confidence; flag suspected, not confirmed, ransomware; preserve existing snapshots, quarantine/hold destructive jobs only under explicit policy and allow authorized review. Separate heuristic detection from true ML. If ML is later required, evaluate on consented/synthetic data, false positives/negatives and resource cost, version model, provide explainable fallback; do not call heuristics AI. Test benign bulk edits and synthetic anomalous patterns, never deploy live malware. Security alert feeds and optional email notifications need actual provider delivery status and configured recipients. Keep audit append-only where feasible, no secret or payload logging; paginate history, log actor/action/outcome/request ID. Do not claim tamper-proof audit unless independently enforced.

## 13. Oracle Cloud deployment
The owner intends the existing Oracle Cloud BACKEND account/server, not the separate AI infrastructure. Confirm current account, VM address, OS, free disk/RAM, ports, tenancy/region, quota and available storage with owner or authorized server access; do not hard-code old IPs or reveal credentials. No paid resources without explicit approval. Use a dedicated Linux service user (datavault), separate PostgreSQL database/role, separate config, data directories and unique unused internal port, e.g. 8090 only after checking. Preserve other services and Caddy routes. Document migration and rollback before changing host.
Suggested sequence (adapt to host):
1. Inspect host with df -h, free -h, ss -ltnp, systemctl and Caddy configuration; inventory existing database and service ownership. Choose a dedicated domain for HTTPS and check DNS. If using a temporary IP-based DNS name ensure certificate issuance works; do not rely on unverified addresses.
2. Install supported Python, PostgreSQL/client tools and Caddy only if absent; create restricted service user and dirs /opt/datavault, /var/lib/datavault, /etc/datavault. Restrict storage and config permissions, run non-root. Set up disk quotas/free-space thresholds; primary storage ideally separate from OS. If remote storage is unavailable, label local-only.
3. Clone repo to dedicated deployment path using authorized access; create venv, install pinned deps, set production environment file owned by root/service group mode 0640 (or secret manager), create dedicated DB role/database with least privileges, run reviewed Alembic migrations. Back up DB before migration; do not drop unrelated data.
4. systemd units datavault-api.service (uvicorn app.main:app bound 127.0.0.1:8090), datavault-worker.service, datavault-scheduler.service. Set WorkingDirectory to backend, EnvironmentFile, User/Group, Restart=on-failure, NoNewPrivileges=true, PrivateTmp=true, explicit writable directories and graceful shutdown. Use sensible worker count and concurrency for available RAM. Keep logs in journald; no debug production logging.
5. Add a separate Caddy site block for chosen API hostname with reverse_proxy 127.0.0.1:8090; validate Caddy config before reload, preserve other sites. Ensure HTTPS and API timeouts/size limits appropriate for direct streaming; configure OCI security lists/NSGs and host firewall to permit only needed public HTTPS/HTTP certificate issuance and restricted SSH. Do not expose PostgreSQL or worker ports. Check both OCI network controls and OS firewall.
6. Configure provider credentials using least-privileged instance identity/dynamic group or restricted secure credentials; validate remote read/write/retention permission in nonproduction. Document provider quota/cost and failure domains. Never commit OCI credentials.
7. Check health locally and externally, run a real authorized browser login/upload/backup/restore test, verify CORS/auth, then set frontend/config.js apiBase to actual HTTPS endpoint and deploy frontend after agreement on auth/job adapter. Keep preview until integration verified.
8. Establish database dump/restore, encrypted manifests and key backup to independent location; test clean-host restoration and document restore order. Monitor disk, queue lag, service errors, failed replication, retention, auth abuse; log rotation and alerting. Maintain rollback instructions for app revision/migrations; do not roll back schema blindly.
Environment template keys: APP_ENV, API_HOST, API_PORT, DATABASE_URL, ALLOWED_ORIGINS, AUTH_MODE, SESSION_SIGNING_KEY or token config, ACCESS_TOKEN_TTL, STORAGE_ROOT, MAX_UPLOAD_BYTES, WORKSPACE_QUOTA_BYTES, KEY_PROVIDER, KMS_KEY_ID or restricted key-file reference, OCI_REGION, OCI_NAMESPACE, OCI_BUCKET, OCI_AUTH_MODE, JOB_CONCURRENCY, JOB_LEASE_SECONDS, SMTP configuration (optional), LOG_LEVEL. No real values in repository. Add startup config validation and fail closed.

## 14. Verification and acceptance (manual/local; no CI)
Unit tests: manifest comparison, tombstones, full/incremental/differential chains, missing/cyclic dependency, duplicate names, empty state, logical vs physical bytes, retention constraints, nonce/key handling, input validation, scheduler timezone/idempotency, anomaly thresholds. Integration: actual PostgreSQL with migrations, storage temp dir/provider test adapter, encryption roundtrip/corrupt ciphertext, transactional rollback, worker lease restart and retries, concurrent mutations, quota races, duplicate request idempotency, remote replica failure. API tests: register/login/logout/expiry/revocation, two isolated accounts including guessed IDs, CORS/preflight and CSRF or bearer policy, upload/download exact bytes, oversized/traversal rejection, delete dependency conflict, safe errors, pagination, settings persistence. End-to-end: actual Vercel frontend against staging Oracle API, desktop/mobile browser, network interruptions and job progress, no local fallback after production error. Verify DB backup and recovery from independent storage, actual restore test and elapsed time. Retention enforcement must be verified with provider test object, no irreversible production lock without approval. Test scheduler by controlled due jobs and restart; no fake timer UI.
Acceptance demo: upload A and B; full F1; modify A, add C, incremental I1; delete B, modify C, differential D1 vs F1; restore F1 then I1 then D1 and verify names/content exactly; show correct chain links and copied bytes; attempt deleting F1 while dependents exist -> conflict; simulate corrupted staging -> failed restore leaves current generation untouched; verify real SHA-256 and restore-test evidence; configure schedule, show actual execution; show independent replica only if verified; validate two accounts cannot see each other's files. Use non-sensitive test fixtures. Measure real elapsed backup/restore durations and document environment, dataset and limitations; no invented benchmark.
Production release requires auth/isolation, migration, failure rollback, security policy, TLS, backups of metadata/keys, quotas, operational runbook, independent restore test and browser integration acceptance. Mark each capability as implemented/tested/configured/blocked separately; do not say production-ready while blockers remain.

## 15. Implementation order and handoff deliverables
Phase 0: inspect current code, document decisions and constraints, create backend skeleton + environment example, database schema/migrations, local manual setup.
Phase 1: auth/tenant isolation, health, workspace, file streaming/encryption, quota, audit; verify exact frontend schema.
Phase 2: real snapshot engine and manifest chain, deletion guards, restore and integrity tests; no fake backup success.
Phase 3: durable worker/scheduler, async API/job polling contract, restore tests and measured objectives; align frontend adapter.
Phase 4: storage adapters, actual replication, verified retention, security signals/notifications and honest protection status.
Phase 5: Oracle deployment and health checks, auth/CORS integration, Vercel frontend config coordinated with frontend agent, browser smoke test, recovery drill, operations docs. No GitHub CI until explicitly authorized.
Deliver backend/README.md with run commands, API schema, env instructions, test instructions/results, known limitations; deployment/runbook.md with concrete verified server paths, service names, hostnames and non-secret configuration; update frontend/API-CONTRACT.md if contract changed, coordinate service.js changes; commit and push coherent work; report exact commit(s), endpoints, deployment status and what still needs owner credentials/approval. Never expose secrets. Do not wait for the UI agent to implement backend logic; the frontend is the interface, backend owns actual operations. If Oracle access or provider credentials are unavailable, build/test locally and report precisely what is needed for live deployment. Do not claim deployment until verified.
