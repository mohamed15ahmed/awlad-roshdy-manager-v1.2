// =========================================================
// reset-config.js — email-based password reset (optional).
//
// To turn it ON: deploy email-reset/Code.gs as a Google Apps Script web app
// (step by step in email-reset/SETUP-AR.md), then paste its "Web app URL" below.
// It looks like:  https://script.google.com/macros/s/AKfy.../exec
//
// Leave it empty ("") to keep email reset OFF — the recovery key still works.
// The URL is not a secret: the script only ever emails the address(es) listed in
// its own ALLOWED_EMAILS setting, with strict rate limits.
// =========================================================
export const RESET_ENDPOINT = "";
