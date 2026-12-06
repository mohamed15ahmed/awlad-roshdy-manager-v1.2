// =========================================================
// email-reset.js — talks to the Google Apps Script in /email-reset.
// The app never sees or stores the code: the server emails it and
// checks it. This file only relays "request code" / "verify code".
// =========================================================
import { RESET_ENDPOINT } from "./reset-config.js";

const VALID_ENDPOINT = /^(https:\/\/[^\s"'<>]+|http:\/\/localhost(:\d+)?\/[^\s"'<>]*)$/;
export const RESEND_COOLDOWN_S = 45;

export function isEmailResetConfigured() { return VALID_ENDPOINT.test(RESET_ENDPOINT || ""); }

export function maskEmail(email) {
  const [user = "", domain = ""] = String(email || "").split("@");
  if (!domain) return "—";
  return `${user.slice(0, 1)}${"*".repeat(Math.max(2, Math.min(5, user.length - 1)))}@${domain}`;
}

async function withTimeout(fn, ms = 25000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fn(ctrl.signal); } finally { clearTimeout(timer); }
}

/**
 * GET only, on purpose. Google Apps Script web apps answer GET requests with
 * CORS headers that browsers accept; reading a POST reply is less dependable,
 * and a POST that reached the server but whose answer we couldn't read would
 * burn a one-time code. One simple, repeatable transport avoids that.
 */
async function call(payload) {
  if (!isEmailResetConfigured()) return { ok: false, error: "not_configured" };
  if (!navigator.onLine) return { ok: false, error: "offline" };
  const qs = new URLSearchParams(payload).toString();
  const url = RESET_ENDPOINT + (RESET_ENDPOINT.includes("?") ? "&" : "?") + qs;
  try {
    const res = await withTimeout((signal) => fetch(url, { signal, credentials: "omit", redirect: "follow", cache: "no-store" }));
    const data = await res.json();
    return data && typeof data === "object" ? data : { ok: false, error: "server_error" };
  } catch (e) {
    return { ok: false, error: e && e.name === "AbortError" ? "timeout" : "network" };
  }
}

export const pingService = () => call({ action: "ping" });
export const requestCode = (email) => call({ action: "request", email });
export const verifyCode = (email, code) => call({ action: "verify", email, code });

export function describeError(res) {
  switch (res && res.error) {
    case "offline": return "محتاج إنترنت عشان نبعت الكود.";
    case "timeout": return "الخدمة اتأخرت في الرد. جرّب تاني بعد شوية.";
    case "network": return "تعذر الوصول لخدمة الإيميل. اتأكد من الإنترنت وجرّب تاني.";
    case "not_allowed": return "الإيميل ده مش مفعّل في خدمة الاسترجاع. استخدم مفتاح الاسترجاع بدل كده.";
    case "rate_limited": return "طلبت كودات كتير. جرّب بعد ساعة، أو استخدم مفتاح الاسترجاع.";
    case "too_soon": return `استنى ${res.retryAfter || RESEND_COOLDOWN_S} ثانية قبل ما تطلب كود تاني.`;
    case "mail_failed": return "تعذر إرسال الإيميل دلوقتي. جرّب بعد شوية.";
    case "invalid": return `الكود غلط. باقي ${res.attemptsLeft ?? 0} محاولات.`;
    case "locked": return "المحاولات خلصت. اطلب كود جديد.";
    case "expired": return "الكود انتهت صلاحيته. اطلب كود جديد.";
    case "no_code": return "اطلب كود الأول.";
    case "busy": return "الخدمة مشغولة. جرّب بعد ثواني.";
    default: return "حصلت مشكلة. جرّب تاني أو استخدم مفتاح الاسترجاع.";
  }
}
