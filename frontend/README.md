# DataVault frontend

An independent static ES-module frontend. No backend, database, production backup engine or credentials are included in this directory.

## Start

From the repository root:

```sh
cd frontend
python3 -m http.server 5173
```

Open http://localhost:5173. Use HTTPS on deployed sites: browser SHA-256 and UUID operations require a secure context. Do not open index.html directly using file://.

## Design

Three directions were considered: a cinematic black cyber-security aesthetic; a conventional light enterprise console; and a forest-green precision vault with editorial typography. The third direction was chosen for trust, legibility, distinctiveness and lightweight SVG motion. The landing experience features an interactive exploded stack of protection layers; the workspace features a selectable recovery timeline. Motion uses CSS, respects reduced-motion preferences and avoids scroll hijacking.

## Local preview

Leave config.js apiBase empty. The workspace uses IndexedDB for non-sensitive demonstration files, recovery points and settings. File uploads/downloads, content hashes, backup method comparison, restore, filtering and deletion operate on real browser-local data. Snapshot payload sizes are logical data copied, not a physical disk allocation measurement. The demo has a 25 MB per-file limit, uses a single workspace, and is intended for a single active tab. It is not a secure backup service. Browser data may be cleared or evicted; all copies are in the same browser origin. No actual independent media, cloud copies, immutable retention, encryption at rest, antivirus, AI monitoring, background schedules, authenticated sessions or system-image recovery are provided in preview. Never use the preview as the only copy of real data.

## Backend agent

See API-CONTRACT.md for the proposed integration interface. Implement the API or adapt service.js to the actual interface; do not modify the workspace UI to hard-code fabricated production results. Set apiBase to the server's HTTPS API endpoint only after testing authentication and authorization. The backend agent owns server-side backup operations, access control, storage, encryption, scheduling, monitoring and deployment infrastructure.

## Deploy frontend

Use a static host with project root set to frontend and no build command; output directory is ".". Hash navigation requires no SPA rewrite. For Vercel select Other framework and frontend root. Configure apiBase before production deployment. Deployment is not automatic from this README.

## Test

Run npm test for module syntax checks and rendering smoke tests. Browser tests are described in QA.md. Production acceptance must also cover authorization, multi-user isolation, restore integrity, physical storage and recovery objectives.

## Landing motion
The vault animates continuously with independent layer drift, signal flow and subtle pointer tilt on fine-pointer devices. The pause button stores a session preference. Motion pauses offscreen and when the document is hidden; reduced-motion users see a static illustration. The public frontend URL is https://datavault-cloud.vercel.app. Local preview storage is origin-scoped: browser data on the previous hostname does not automatically migrate. Use non-sensitive test files only. For server implementation, read ../BACKEND_IMPLEMENTATION.md.

### Vercel production → Oracle

The canonical Vercel origin `https://datavault-cloud.vercel.app` loads the Oracle API directly over HTTPS. Configure that exact origin in the Oracle DataVault service's `DATAVAULT_ORIGINS` list before deploying the frontend. Cross-origin requests use the short-lived bearer token in tab-scoped sessionStorage and omit cookies. Reloading the same tab restores the token; server expiration and logout still invalidate it. Browser scripts can access sessionStorage, so this is not an HttpOnly-cookie session. Files go directly between the browser and Oracle, not through Vercel. Local development and other origins remain local previews. To view old browser-only data after activating the Vercel integration, use `https://datavault-cloud.vercel.app/?preview=1#/overview` on the original browser; local preview records are not automatically uploaded.

Before rolling out, confirm an OPTIONS request to `/api/v1/files` carrying the exact Vercel Origin, POST method and Authorization header returns 200 with the exact Access-Control-Allow-Origin. Validate the browser sign-in and file flow with existing test credentials where available.
