# DataVault backend: single-instance release

DataVault is a file-level backup and recovery web app for files users upload. The backend supports server accounts, one private workspace per account, encrypted file uploads/downloads, full/incremental/differential recovery points, integrity verification, transactional restores, and server-side scheduled full backups. It does not back up a whole device or run a native file monitor.

## Run locally

From the repository root, install Python 3.11 or later, set up a virtual environment and install dependencies:

```sh
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements-test.txt
mkdir -m 700 backend/data
(umask 077; openssl rand -base64 32 > backend/data/storage.key)
export DATAVAULT_KEY_FILE="$PWD/backend/data/storage.key"
export DATAVAULT_STORAGE="$PWD/backend/data/state"
export DATAVAULT_FRONTEND="$PWD/frontend"
export DATAVAULT_ALLOW_SIGNUP=1
cd backend
.venv/bin/uvicorn main:create_app --factory --host 127.0.0.1 --port 8090
```

Open `http://127.0.0.1:8090`. This is the same frontend the static preview uses, but the backend serves a no-cache connected configuration. The Vercel static configuration remains in preview mode until integration and rollout are authorized. A token lasts one hour and is held only in browser memory: reloading or opening a new tab requires sign-in. No cookies or session tokens in local storage. Set `DATAVAULT_ORIGINS` only if connecting an approved separate HTTPS frontend. Verify browser CORS against the actual deployment before switching that frontend to live mode.

Run `cd backend && .venv/bin/python -m pytest -q` and `cd frontend && npm test` from the repo root, respectively. See [the Oracle runbook](deploy/runbook.md) for deployment, quota, and rollback.

## Behavior and limits

- File content uses libsodium Secretstream authenticated encryption. Each encrypted version uses a distinct header and authenticates its account and version identity. File reads validate the entire file before download/restore. Metadata and filenames are not encrypted by the application; keep permissions restricted and use encrypted host/block storage for metadata.
- A recovery point pins immutable versions; it does not duplicate ciphertext that already exists on this node. Differential backups use the latest full point; incremental backups use the latest point. Deletions are recorded, ancestors with dependents are protected, and a failed restore does not replace the active library. Verification is content integrity, not an independent disaster-recovery test.
- SQLite keeps the single-instance launch deliberately isolated from databases used by other services. Its rollback journal, metadata, encrypted objects and filesystem overhead share the dedicated persistent 1 GB environment. Blob accounting is global, not 1 GB per account. The default Oracle service caps encrypted payloads at 900 MB and requires additional free filesystem headroom, so usable file capacity is lower than 1 GB. Restore points that reference old versions continue to use storage until their last reference is deleted. Files are limited to 25 MiB each; one batch is at most 52 MiB including form overhead, with up to 20 files. Up to 500 current files and 128 recovery points per workspace. Public registration is off by default and has a 30-account ceiling when enabled.
- The scheduler is a systemd timer in Oracle. It checks for due schedules every five minutes and runs daily, weekly, or 30-day full backups against the server library. Due work is retried on the next timer invocation if its transaction never committed; an explicit operation failure goes to the workspace activity and the schedule advances. It does not check devices or catch up every missed occurrence. Scheduling is local, synchronous, and uses limited storage; no distributed job system is configured.
- Off-site copies, provider retention locks, tamper-proof logs, malware detection, external alerts, independent restore tests, and email-based account recovery are not enabled or implied. Retention and alert fields are preferences only. Never use a single-node DataVault as the sole copy of important files.

API compatibility is documented in [the frontend contract](../frontend/API-CONTRACT.md). `GET /api/v1/health/live` checks the process; `GET /api/v1/health/ready` checks database reachability and directory access. Verify the mount, permissions, and an actual restore separately.
