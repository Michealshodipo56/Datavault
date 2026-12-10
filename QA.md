# Frontend release verification

Run from the repository root:

- npm install
- npm test
- npx playwright install chromium
- npm run test:browser

Browser coverage: public hero layer controls, entry navigation, upload, full and incremental snapshots, integrity verification, removal, restoration and download. Both mobile and desktop Chromium profiles are configured.

Manual acceptance still required: verify visual composition at 360, 768, 1280 and 1920 px; keyboard traversal and focus restoration; mobile navigation; file errors and quota failure; differential restore chains; reduced-motion mode; Safari/Firefox; real backend session expiry, API failure and concurrent jobs. Run Lighthouse on the deployed HTTPS frontend before making performance claims. No production security or accessibility certification is implied by the preview.

Do not publish a production readiness score until actual browser and backend evidence exists.

CI is intentionally disabled during UI development. Run these checks manually when needed; do not add GitHub Actions without explicit approval. New UI acceptance: verify comparison sliders, recovery dependency highlighting, Ctrl/Cmd+K search and keyboard traversal, help accordions, file sorting, file details, upload selection removal and duplicate-name warnings, and backup detail dialogs.
