# DataVault

DataVault is a file-level backup and recovery web application with a static JavaScript frontend and an isolated Python/FastAPI backend hosted on Oracle Cloud.

**Live website:** https://datavault-cloud.vercel.app

## Features

- Private accounts and revocable sessions
- Encrypted file uploads and downloads
- Full, incremental and differential recovery points
- Integrity verification and transactional restoration
- Server-managed scheduled backups and shared storage accounting

## Repository structure

The frontend source, styles, entry point and package configuration are at the repository root. `backend/` contains the API, storage engine, tests and Oracle deployment files. `tests/` contains frontend tests. `dist/` is generated and contains only public browser assets.

## Local development

Run `npm install`, `npm test` and `npm start` from the repository root. Open http://localhost:5173. Local preview uses browser-local data; never use it as the only copy of important files. For a connected local instance see [backend setup](backend/README.md).

## Deployment

Vercel uses the repository root, Other framework, `npm run build` and output directory `dist`. The production hostname and existing Oracle API configuration are unchanged. Only browser assets are copied to the public output; backend code, documentation and test files are excluded. The Oracle release layout remains unchanged; its installer copies browser assets into the existing isolated frontend directory. See [Oracle runbook](backend/deploy/runbook.md).

## Documentation

- [Frontend guide](FRONTEND.md)
- [API contract](API-CONTRACT.md)
- [Release verification](QA.md)
- [Backend documentation](backend/README.md)
- [Original backend implementation plan](BACKEND_IMPLEMENTATION.md)

## Limitations

The backend is a single-node file backup system, not independent disaster recovery or whole-device backup. Off-site replication and immutable retention are not configured.
