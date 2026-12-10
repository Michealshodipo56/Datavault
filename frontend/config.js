// Only the established Vercel production address connects to Oracle.
// Explicit local preview remains available for existing browser-only data.
export function apiBaseFor(location) {
 if (location?.origin !== "https://datavault-cloud.vercel.app") return "";
 if (new URLSearchParams(location.search).get("preview") === "1") return "";
 return "https://datavault.145-241-223-113.sslip.io/api/v1";
}
export const config = Object.freeze({ apiBase: apiBaseFor(globalThis.location) });
