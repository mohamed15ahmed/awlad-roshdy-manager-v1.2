// =========================================================
// auth.js — Admin-only local authentication (brief section 7:
// "First Version: Login screen, no public registration, admin
// account only"). Credentials are hashed with PBKDF2 (security.js)
// and never leave the device. When firebase-init.js reports a
// configured project, this module should be swapped for Firebase
// Authentication — the login UI and session flow are already built
// to make that swap a drop-in change (see README).
// =========================================================
import { getSetting, setSetting, addAuditLog } from "./db.js";
import { hashPassword, verifyPassword, registerFailedAttempt, clearLoginThrottle, isLockedOut } from "./security.js";

const SESSION_KEY = "__session__";
// الجلسة بتفضل محفوظة على الجهاز (localStorage) عشان صاحب المحل يسجّل
// دخول مرة واحدة ويدخل على طول بعد كده، من غير ما يكتب الإيميل
// والباسورد كل مرة. الصلاحية 180 يوم وبتتجدد مع الاستخدام، وتسجيل
// الخروج اليدوي أو القفل التلقائي (لو فعّله من الإعدادات) بينهيها.
const SESSION_DAYS = 180;

function saveSession(email) {
  const now = Date.now();
  const value = JSON.stringify({ email, at: now, expiresAt: now + SESSION_DAYS * 86400000 });
  try { localStorage.setItem(SESSION_KEY, value); } catch { /* ignore */ }
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

export async function isSetupComplete() {
  const admin = await getSetting("admin_account");
  return !!admin;
}

// ---- Recovery key -------------------------------------------------
// There is no server, so there is no "send me a reset email". Instead the
// owner gets a one-time recovery key at setup (write it down / photograph
// it). Only a salted PBKDF2 hash of the key is stored on the device.
const KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
function generateRecoveryKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = Array.from(bytes, (b) => KEY_ALPHABET[b % 32]); // 256 % 32 === 0 → unbiased
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}
function normalizeKey(input) {
  return (input || "").toUpperCase().split("").filter((c) => KEY_ALPHABET.includes(c)).join("");
}

/** True only once the owner confirmed they saved the key (so an unseen key never counts as "protected"). */
export async function hasRecoveryKey() {
  const admin = await getSetting("admin_account");
  return !!(admin && admin.recovery && admin.recovery.confirmed === true);
}

export async function confirmRecoveryKey() {
  const admin = await getSetting("admin_account");
  if (!admin || !admin.recovery) return;
  await setSetting("admin_account", { ...admin, recovery: { ...admin.recovery, confirmed: true } });
}

/** Starts a logged-in session for the (already verified) admin. */
export async function beginSession() {
  const admin = await getSetting("admin_account");
  if (!admin) return;
  await setSetting("current_user_email", admin.email);
  saveSession(admin.email);
}

/** Creates (or replaces) the recovery key. Returns the readable key — shown ONCE. */
export async function createRecoveryKey() {
  const admin = await getSetting("admin_account");
  if (!admin) throw new Error("No admin account");
  const key = generateRecoveryKey();
  const { hash, salt } = await hashPassword(normalizeKey(key));
  await setSetting("admin_account", { ...admin, recovery: { hash, salt, confirmed: false, created_at: new Date().toISOString() } });
  await addAuditLog("RECOVERY_KEY_CREATED", "user", admin.email);
  return key;
}

export async function resetPasswordWithRecoveryKey(keyInput, newPassword) {
  const lockUntil = isLockedOut();
  if (lockUntil) return { ok: false, code: "locked", secondsLeft: Math.ceil((lockUntil - Date.now()) / 1000) };
  const admin = await getSetting("admin_account");
  if (!admin || !admin.recovery) return { ok: false, code: "no_key" };

  const valid = await verifyPassword(normalizeKey(keyInput), admin.recovery.hash, admin.recovery.salt);
  if (!valid) {
    registerFailedAttempt();
    await addAuditLog("RECOVERY_FAILED", "user", admin.email);
    return { ok: false, code: "invalid" };
  }
  const { hash, salt, iterations } = await hashPassword(newPassword);
  await setSetting("admin_account", { ...admin, hash, salt, iterations });
  clearLoginThrottle();
  const newKey = await createRecoveryKey(); // rotate: the used key is no longer valid
  await addAuditLog("PASSWORD_RESET_WITH_KEY", "user", admin.email);
  return { ok: true, newKey };
}

// ---- Registered email + email-code reset --------------------------
export async function getRegisteredEmail() {
  const admin = await getSetting("admin_account");
  return admin ? admin.email : null;
}

// In-memory only (lost on refresh): proof that the emailed code was just verified.
let emailResetGrantUntil = 0;
export function grantEmailReset() { emailResetGrantUntil = Date.now() + 10 * 60 * 1000; }

/** Only works right after the server confirmed the emailed code. Issues a fresh recovery key. */
export async function resetPasswordAfterEmail(newPassword) {
  if (!emailResetGrantUntil || Date.now() > emailResetGrantUntil) return { ok: false, code: "not_verified" };
  emailResetGrantUntil = 0; // single use
  const admin = await getSetting("admin_account");
  if (!admin) return { ok: false, code: "no_account" };
  const { hash, salt, iterations } = await hashPassword(newPassword);
  await setSetting("admin_account", { ...admin, hash, salt, iterations });
  clearLoginThrottle();
  const newKey = await createRecoveryKey(); // the old key may be lost — issue a new one
  await addAuditLog("PASSWORD_RESET_WITH_EMAIL", "user", admin.email);
  return { ok: true, newKey };
}

export async function changeEmail(newEmail, password) {
  const email = String(newEmail || "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return { ok: false, code: "invalid_email" };
  if (!(await verifyCurrentPassword(password))) return { ok: false, code: "bad_password" };
  const admin = await getSetting("admin_account");
  await setSetting("admin_account", { ...admin, email });
  await setSetting("current_user_email", email);
  saveSession(email);
  await addAuditLog("EMAIL_CHANGED", "user", email);
  return { ok: true, email };
}

export async function verifyCurrentPassword(password) {
  const admin = await getSetting("admin_account");
  return !!admin && (await verifyPassword(password, admin.hash, admin.salt));
}

export async function setupAdmin(email, password) {
  const { hash, salt, iterations } = await hashPassword(password);
  await setSetting("admin_account", { email: email.trim().toLowerCase(), hash, salt, iterations, created_at: new Date().toISOString() });
  await setSetting("current_user_email", email.trim().toLowerCase());
  await addAuditLog("ADMIN_SETUP", "user", email.trim().toLowerCase());
  clearLoginThrottle();
  return createRecoveryKey();
}

// ---- Auto-lock setting (minutes; 0 = off) ---------------------------
// الافتراضي من v1.3: مقفول، عشان الدخول يبقى مباشر. اللي عايز حماية
// إضافية يفعّله من الإعدادات ← الأمان. الترحيل بيحصل مرة واحدة بس
// للأجهزة اللي كانت على الافتراضي القديم (15 دقيقة).
export async function getAutoLockMinutes() {
  const migrated = await getSetting("auto_lock_v13_migrated", false);
  if (!migrated) {
    await setSetting("auto_lock_minutes", 0);
    await setSetting("auto_lock_v13_migrated", true);
    return 0;
  }
  const v = await getSetting("auto_lock_minutes", 0);
  return Number.isFinite(Number(v)) ? Number(v) : 0;
}
export async function setAutoLockMinutes(m) {
  await setSetting("auto_lock_minutes", Number(m) || 0);
}

export async function login(email, password) {
  const lockUntil = isLockedOut();
  if (lockUntil) {
    const secs = Math.ceil((lockUntil - Date.now()) / 1000);
    return { ok: false, code: "locked", secondsLeft: secs };
  }
  const admin = await getSetting("admin_account");
  if (!admin) return { ok: false, code: "unauthorized" };

  const emailOk = email.trim().toLowerCase() === admin.email;
  const passOk = emailOk && (await verifyPassword(password, admin.hash, admin.salt));

  if (!emailOk || !passOk) {
    registerFailedAttempt();
    await addAuditLog("LOGIN_FAILED", "user", email.trim().toLowerCase());
    return { ok: false, code: "invalid" };
  }

  clearLoginThrottle();
  await setSetting("current_user_email", admin.email);
  saveSession(admin.email);
  await addAuditLog("LOGIN_SUCCESS", "user", admin.email);
  return { ok: true };
}

export function getSession() {
  try {
    let raw = localStorage.getItem(SESSION_KEY);
    if (!raw) {
      // ترحيل جلسة v1.2 (كانت في sessionStorage) من غير ما نطلب دخول جديد
      raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        const old = JSON.parse(raw);
        if (old?.email) { saveSession(old.email); raw = localStorage.getItem(SESSION_KEY); }
      }
    }
    const session = JSON.parse(raw || "null");
    if (!session?.email) return null;
    if (session.expiresAt && Date.now() > session.expiresAt) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    // تجديد الصلاحية مع الاستخدام (مرة في اليوم بالكتير)
    if (!session.at || Date.now() - session.at > 86400000) saveSession(session.email);
    return session;
  } catch { return null; }
}

export function isAuthenticated() {
  return !!getSession();
}

export async function logout() {
  const s = getSession();
  if (s) await addAuditLog("LOGOUT", "user", s.email);
  try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}
