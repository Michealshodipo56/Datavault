<div align="center">
  <a href="https://datavault-cloud.vercel.app/"><img src="social-preview.jpg" alt="DataVault project preview" width="900"></a>

# DataVault

**Back up. Recover.**

[![Open live site](https://img.shields.io/badge/Open%20live%20site-C0E65E?style=for-the-badge&logo=vercel&logoColor=121212)](https://datavault-cloud.vercel.app/)

</div>

File-level backup and recovery web app with encrypted storage, recovery points, integrity checks and file restoration.

## At a glance

| Explore | What it does |
| --- | --- |
| **Back up** | Create full, incremental or differential recovery points. |
| **Verify** | Check backup integrity and review recovery points before restoring. |
| **Restore** | Recover earlier file versions; this is a single-node file backup tool. |

## Features

- Private accounts and revocable sessions
- Encrypted file uploads and downloads
- Full, incremental and differential recovery points
- Integrity verification and transactional restoration
- Server-managed scheduled backups and shared storage accounting

## Repository structure

The frontend source, styles, entry point and package configuration are at the repository root. `backend/` contains the API, storage engine, tests and Oracle deployment files. `tests/` contains frontend tests. `dist/` is generated and contains only public browser assets.

## Local development

Run these commands from the repository root:

```sh
npm install
npm test
npm start
```

Open [localhost:5173](http://localhost:5173). Local preview uses browser-local data; never use it as the only copy of important files. For a connected local instance see [backend setup](backend/README.md).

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
