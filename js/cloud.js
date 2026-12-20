// =========================================================
// cloud.js — المزامنة السحابية بين الأجهزة (Firebase)
//
// الفكرة ببساطة:
//   - البيانات بتفضل محفوظة على الموبايل الأول (IndexedDB) والتطبيق
//     بيشتغل أوفلاين عادي جداً.
//   - لو المزامنة مفعّلة (js/cloud-config.js) والجهاز مربوط بحساب،
//     أي تعديل بيترفع للسحابة، وأي تعديل من موبايل تاني مربوط بنفس
//     الحساب بينزل هنا. يعني الموبايلين بيبقوا نسخة واحدة.
//   - الربط بيتم مرة واحدة بس من الإعدادات، وبعدها المزامنة تلقائية
//     ومش بيطلب إيميل ولا باسورد تاني (بيجدد الجلسة لوحده).
//
// التنفيذ بيستخدم Firebase REST APIs مباشرة (Auth + Firestore +
// Storage) من غير أي مكتبة خارجية ولا CDN، فالتطبيق يفضل زي ما هو:
// ملفات ثابتة تنفع على GitHub Pages.
//
// قواعد الدمج: الأحدث يكسب (updated_at). الحذف النهائي من سلة
// المحذوفات بيتنقل للأجهزة التانية عن طريق "tombstones".
// =========================================================
import { dbPut, dbGet, dbGetAll, dbDelete, getSetting, setSetting } from "./db.js";
import { CLOUD_CONFIG, isCloudConfigured, cloudFileMode } from "./cloud-config.js";

export { isCloudConfigured, cloudFileMode };

const ACCOUNT_KEY = "cloud_account";

// ---------------------------------------------------------------
// حالة الربط
// ---------------------------------------------------------------
export async function getCloudAccount() {
  const acc = await getSetting(ACCOUNT_KEY, null);
  return acc && acc.uid ? acc : null;
}

export async function isCloudLinked() {
  return isCloudConfigured() && !!(await getCloudAccount());
}

export async function getCloudStatus() {
  const [account, lastSync, lastError] = await Promise.all([
    getCloudAccount(),
    getSetting("last_sync_time", null),
    getSetting("last_sync_error", null),
  ]);
  const [companies, invoices, attachments] = await Promise.all([
    dbGetAll("companies"), dbGetAll("invoices"), dbGetAll("attachments"),
  ]);
  const pending = [...companies, ...invoices, ...attachments]
    .filter((r) => r.sync_status !== "synced").length;
  return {
    configured: isCloudConfigured(),
    linked: !!account,
    email: account?.email || null,
    lastSync,
    lastError,
    pending,
  };
}

// ---------------------------------------------------------------
// أخطاء مفهومة بالعربي
// ---------------------------------------------------------------
function friendlyError(code, fallback) {
  const map = {
    EMAIL_EXISTS: "الإيميل ده مسجّل قبل كده. استخدم «ربط الحساب» بدل إنشاء حساب جديد، بنفس الباسورد.",
    EMAIL_NOT_FOUND: "الإيميل ده مش مسجّل. لو دي أول مرة، استخدم «إنشاء الحساب السحابي».",
    INVALID_PASSWORD: "كلمة المرور غير صحيحة.",
    INVALID_LOGIN_CREDENTIALS: "الإيميل أو كلمة المرور غير صحيحة. لو لسه ما عملتش حساب، استخدم «إنشاء الحساب السحابي».",
    USER_DISABLED: "الحساب ده متوقف من Firebase.",
    WEAK_PASSWORD: "كلمة المرور قصيرة — لازم 6 حروف على الأقل (ويُفضّل 8+).",
    INVALID_EMAIL: "شكل الإيميل غير صحيح.",
    OPERATION_NOT_ALLOWED: "تسجيل الدخول بالإيميل مش مفعّل في مشروع Firebase. فعّله من Authentication ← Sign-in method ← Email/Password (الخطوات في SETUP-CLOUD-AR.md).",
    TOO_MANY_ATTEMPTS_TRY_LATER: "محاولات كتير غلط. استنى شوية وحاول تاني.",
    PERMISSION_DENIED: "Firebase رفض الوصول. غالباً قواعد الأمان (Rules) مش منشورة أو مش مظبوطة — راجع SETUP-CLOUD-AR.md.",
  };
  return map[code] || fallback || "حصلت مشكلة في الاتصال بالسحابة. تأكد من الإنترنت وحاول تاني.";
}

async function readError(res) {
  try {
    const body = await res.json();
    const code = body?.error?.message || body?.error?.status || "";
    return friendlyError(String(code).split(" ")[0], null);
  } catch {
    return friendlyError("", null);
  }
}


// إعادة محاولة عند قطع الاتصال لحظياً (شبكة موبايل). كل طلبات
// المزامنة آمنة للتكرار: الكتابة فوق نفس السجل، والرفع فوق نفس الملف.
async function fetchWithRetry(url, options = {}, attempts = 3) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------
// Firebase Auth (REST)
// ---------------------------------------------------------------
async function authRequest(endpoint, payload) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${endpoint}?key=${encodeURIComponent(CLOUD_CONFIG.apiKey)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }
  );
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

async function saveAccount(data, email) {
  const account = {
    uid: data.localId || data.user_id,
    email: (email || data.email || "").trim().toLowerCase(),
    idToken: data.idToken || data.id_token,
    refreshToken: data.refreshToken || data.refresh_token,
    expiresAt: Date.now() + Number(data.expiresIn || data.expires_in || 3600) * 1000,
  };
  await setSetting(ACCOUNT_KEY, account);
  return account;
}

async function markAllPending() {
  // عند الربط، كل البيانات المحلية لازم تترفع مرة واحدة على الأقل
  // (صور الفواتير اللي اتزامنت قبل كده مش هتترفع تاني).
  for (const store of ["companies", "invoices", "attachments"]) {
    for (const record of await dbGetAll(store)) {
      if (record.sync_status !== "pending") {
        await dbPut(store, { ...record, sync_status: "pending" });
      }
    }
  }
  await setSetting("cloud_cursors", null);
}

/** أول مرة: إنشاء الحساب السحابي (على موبايل واحد بس). */
export async function cloudSignUp(email, password) {
  if (!isCloudConfigured()) throw new Error("المزامنة مش مفعّلة في النسخة دي (js/cloud-config.js فاضي).");
  const data = await authRequest("signUp", { email: email.trim(), password, returnSecureToken: true });
  const account = await saveAccount(data, email);
  await markAllPending();
  return account;
}

/** أي موبايل تاني (أو نفس الموبايل بعد فصل): ربط بنفس الحساب. */
export async function cloudSignIn(email, password) {
  if (!isCloudConfigured()) throw new Error("المزامنة مش مفعّلة في النسخة دي (js/cloud-config.js فاضي).");
  const data = await authRequest("signInWithPassword", { email: email.trim(), password, returnSecureToken: true });
  const account = await saveAccount(data, email);
  await markAllPending();
  return account;
}

/** إيميل استرجاع باسورد الحساب السحابي (من Firebase نفسه). */
export async function cloudPasswordReset(email) {
  await authRequest("sendOobCode", { requestType: "PASSWORD_RESET", email: email.trim() });
}

/** فصل الجهاز عن السحابة — البيانات المحلية ما بتتمسحش. */
export async function cloudUnlink() {
  await setSetting(ACCOUNT_KEY, null);
  await setSetting("cloud_cursors", null);
  await setSetting("last_sync_error", null);
  // السجلات بتفضل "متزامنة" محلياً؛ لو اتربط حساب تاني، أول مزامنة
  // هتسحب كل اللي على السحابة، وأي تعديل محلي جديد هيترفع عادي.
}

async function getValidToken() {
  const account = await getCloudAccount();
  if (!account) return null;
  if (account.idToken && account.expiresAt - Date.now() > 5 * 60_000) {
    return { account, token: account.idToken };
  }
  // تجديد الجلسة تلقائياً — ده اللي بيخلي الربط "مرة واحدة وخلاص".
  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(CLOUD_CONFIG.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: account.refreshToken }),
    }
  );
  if (!res.ok) {
    // الجلسة انتهت فعلاً (مثلاً الباسورد اتغيّر) — لازم ربط من جديد.
    await setSetting(ACCOUNT_KEY, null);
    throw new Error("جلسة المزامنة انتهت. اربط الحساب تاني من الإعدادات ← المزامنة السحابية (مرة واحدة).");
  }
  const data = await res.json();
  const updated = await saveAccount(
    { localId: account.uid, idToken: data.id_token, refreshToken: data.refresh_token, expiresIn: data.expires_in },
    account.email
  );
  return { account: updated, token: updated.idToken };
}

// ---------------------------------------------------------------
// Firestore (REST) — تحويل القيم من/إلى صيغة Firestore
// ---------------------------------------------------------------
function encodeValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === "object") {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = encodeValue(val);
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}
function decodeValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("integerValue" in v) return Number(v.integerValue);
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decodeValue);
  if ("mapValue" in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = decodeValue(val);
    return out;
  }
  return null;
}
function encodeDoc(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = encodeValue(v);
  }
  return { fields };
}
function decodeDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc.fields || {})) out[k] = decodeValue(v);
  return out;
}

function firestoreBase() {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(CLOUD_CONFIG.projectId)}/databases/(default)/documents`;
}

async function firestoreFetch(token, path, options = {}) {
  const url = path.startsWith(":") ? `${firestoreBase()}${path}` : `${firestoreBase()}/${path}`;
  const res = await fetchWithRetry(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  if (!res.ok) throw new Error(await readError(res));
  return res.status === 204 ? null : res.json();
}

async function putRemote(token, uid, collection, id, obj) {
  // commit + REQUEST_TIME: السيرفر بيختم كل سجل بوقته هو (synced_at)،
  // والمزامنة بتسحب اللي اتغيّر بعد آخر مرة بس — مش كل البيانات كل
  // مرة — فالحصة المجانية ما بتتاكلش، وساعة موبايل غلط ما تبوّظش حاجة.
  const name = `projects/${CLOUD_CONFIG.projectId}/databases/(default)/documents/users/${uid}/${collection}/${id}`;
  await firestoreFetch(token, ":commit", {
    method: "POST",
    body: JSON.stringify({
      writes: [{
        update: { name, fields: encodeDoc(obj).fields },
        updateTransforms: [{ fieldPath: "synced_at", setToServerValue: "REQUEST_TIME" }],
      }],
    }),
  });
}

async function getRemote(token, uid, collection, id) {
  try {
    const doc = await firestoreFetch(token, `users/${uid}/${collection}/${encodeURIComponent(id)}`);
    return doc ? decodeDoc(doc) : null;
  } catch { return null; }
}

/** اللي اتغيّر على السحابة بعد وقت معيّن بس (synced_at بتوقيت السيرفر). */
async function queryChanged(token, uid, collection, sinceIso) {
  const data = await firestoreFetch(token, `users/${uid}:runQuery`, {
    method: "POST",
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collection }],
        where: {
          fieldFilter: {
            field: { fieldPath: "synced_at" },
            op: "GREATER_THAN",
            value: { timestampValue: sinceIso },
          },
        },
        orderBy: [{ field: { fieldPath: "synced_at" }, direction: "ASCENDING" }],
      },
    }),
  });
  return (Array.isArray(data) ? data : [])
    .filter((row) => row.document)
    .map((row) => decodeDoc(row.document));
}

async function deleteRemote(token, uid, collection, id) {
  try {
    await firestoreFetch(token, `users/${uid}/${collection}/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch { /* مش موجود أصلاً = تمام */ }
}

// ---------------------------------------------------------------
// ملفات الفواتير (صور/PDF) — وضعين:
//  أ) storageBucket مليان: Firebase Storage (خطة Blaze).
//  ب) فاضي: الملف بيتقسم أجزاء base64 جوه Firestore (Spark مجاني،
//     من غير كارت — بس المساحة الإجمالية 1GB).
// المسار ثابت لكل فاتورة فالتعديل بيكتب فوق القديم.
// ---------------------------------------------------------------
function storageUrl(path) {
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(CLOUD_CONFIG.storageBucket)}/o/${encodeURIComponent(path)}`;
}

const CHUNK_CHARS = 600_000; // تحت حد مستند Firestore (1MiB) بأمان

function blobToBase64(blob) {
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  });
}
function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || "application/octet-stream" });
}

/** بيرفع الملف ويرجع storage_path اللي هيتسجل في سجل الفاتورة. */
async function uploadFile(token, uid, kind, id, blob) {
  const path = `users/${uid}/files/${kind}/${id}`;
  if (cloudFileMode() === "storage") {
    const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(CLOUD_CONFIG.storageBucket)}/o?uploadType=media&name=${encodeURIComponent(path)}`;
    const res = await fetchWithRetry(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": blob.type || "application/octet-stream" },
      body: blob,
    });
    if (!res.ok) throw new Error(await readError(res));
    return path;
  }
  const b64 = await blobToBase64(blob);
  const total = Math.max(1, Math.ceil(b64.length / CHUNK_CHARS));
  for (let i = 0; i < total; i++) {
    await putRemote(token, uid, "fileChunks", `${kind}-${id}-${i}`, {
      id: `${kind}-${id}-${i}`, file_id: id, kind, index: i, total,
      data: b64.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS),
    });
  }
  return `firestore:${path}`;
}

async function downloadFile(token, uid, storagePath, fallbackType, fileName) {
  let blob;
  if (storagePath.startsWith("firestore:")) {
    const parts = storagePath.slice("firestore:".length).split("/"); // users/uid/files/kind/id
    const kind = parts[3], id = parts[4];
    const first = await getRemote(token, uid, "fileChunks", `${kind}-${id}-0`);
    if (!first) throw new Error("ملف الفاتورة مش موجود على السحابة.");
    let b64 = first.data || "";
    for (let i = 1; i < Number(first.total || 1); i++) {
      const chunk = await getRemote(token, uid, "fileChunks", `${kind}-${id}-${i}`);
      if (!chunk) throw new Error("ملف الفاتورة على السحابة ناقص جزء منه.");
      b64 += chunk.data || "";
    }
    blob = base64ToBlob(b64, fallbackType);
  } else {
    const res = await fetchWithRetry(`${storageUrl(storagePath)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(await readError(res));
    blob = await res.blob();
  }
  const type = blob.type && blob.type !== "application/octet-stream" ? blob.type : (fallbackType || blob.type);
  try { return new File([blob], fileName || "invoice", { type }); }
  catch { return new Blob([blob], { type }); }
}

async function deleteFile(token, uid, kind, id) {
  const path = `users/${uid}/files/${kind}/${id}`;
  if (cloudFileMode() === "storage") {
    try {
      await fetch(storageUrl(path), { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    } catch { /* تجاهل */ }
    return;
  }
  const first = await getRemote(token, uid, "fileChunks", `${kind}-${id}-0`);
  const total = Number(first?.total || 0);
  for (let i = 0; i < total; i++) {
    await deleteRemote(token, uid, "fileChunks", `${kind}-${id}-${i}`);
  }
}

// ---------------------------------------------------------------
// المزامنة نفسها
// ---------------------------------------------------------------
const timeOf = (r) => new Date(r?.updated_at || r?.created_at || 0).getTime() || 0;
const isDirty = (r) => r.sync_status !== "synced";
const ENTITY_OF = { companies: "company", invoices: "invoice", attachments: "attachment" };
const EPOCH = "1970-01-01T00:00:00.000Z";

let syncInFlight = null;

/**
 * مزامنة كاملة رايح جاي. آمنة تتنده كذا مرة — لو فيه مزامنة شغالة
 * بترجع نفس الوعد بدل ما تبدأ واحدة تانية فوقها.
 * بترجع { ok, pushed, pulled, deleted, reason? } ومش بترمي أخطاء.
 */
export function syncNow() {
  if (syncInFlight) return syncInFlight;
  syncInFlight = doSync()
    .catch(async (err) => {
      const message = err?.message || "فشلت المزامنة";
      await setSetting("last_sync_error", message).catch(() => {});
      return { ok: false, reason: message, pushed: 0, pulled: 0, deleted: 0 };
    })
    .finally(() => { syncInFlight = null; });
  return syncInFlight;
}

async function getCursors(uid) {
  const saved = await getSetting("cloud_cursors", null);
  if (!saved || saved.uid !== uid) return { uid, companies: EPOCH, invoices: EPOCH, attachments: EPOCH, tombstones: EPOCH };
  return saved;
}

async function doSync() {
  if (!isCloudConfigured()) return { ok: false, reason: "not-configured", pushed: 0, pulled: 0, deleted: 0 };
  if (!navigator.onLine) return { ok: false, reason: "offline", pushed: 0, pulled: 0, deleted: 0 };
  const auth = await getValidToken();
  if (!auth) return { ok: false, reason: "not-linked", pushed: 0, pulled: 0, deleted: 0 };
  const { account, token } = auth;
  const uid = account.uid;
  const cursors = await getCursors(uid);
  let pushed = 0, pulled = 0, deleted = 0;

  // ---- 1) ارفع الحذف النهائي المحلي، واسحب حذف الأجهزة التانية ----
  const localTombstones = await dbGetAll("tombstones").catch(() => []);
  for (const t of localTombstones.filter((x) => x.sync_status !== "synced")) {
    await putRemote(token, uid, "tombstones", t.id, { ...t, sync_status: "synced" });
    const store = { company: "companies", invoice: "invoices", attachment: "attachments" }[t.entity_type];
    if (store) {
      // لو السجل اتعدّل على جهاز تاني بعد الحذف، التعديل الأحدث يكسب
      const remote = await getRemote(token, uid, store, t.entity_id);
      if (!remote || timeOf(remote) <= new Date(t.deleted_at).getTime()) {
        await deleteRemote(token, uid, store, t.entity_id);
        if (t.entity_type === "invoice") await deleteFile(token, uid, "invoices", t.entity_id);
        if (t.entity_type === "attachment") await deleteFile(token, uid, "attachments", t.entity_id);
      }
    }
    await dbPut("tombstones", { ...t, sync_status: "synced" });
    deleted++;
  }
  const remoteTombstones = await queryChanged(token, uid, "tombstones", cursors.tombstones);
  for (const t of remoteTombstones) {
    if (t.synced_at && t.synced_at > cursors.tombstones) cursors.tombstones = t.synced_at;
    const store = { company: "companies", invoice: "invoices", attachment: "attachments" }[t.entity_type];
    if (store) {
      const local = await dbGet(store, t.entity_id);
      if (local && timeOf(local) <= new Date(t.deleted_at).getTime()) {
        if (t.entity_type === "invoice") {
          for (const a of await dbGetAll("attachments")) {
            if (a.invoice_id === t.entity_id) await dbDelete("attachments", a.id);
          }
        }
        await dbDelete(store, t.entity_id);
        deleted++;
      }
    }
    await dbPut("tombstones", { ...t, sync_status: "synced" });
  }
  const tombKeys = new Set((await dbGetAll("tombstones").catch(() => []))
    .map((t) => `${t.entity_type}:${t.entity_id}`));

  // ---- 2) ارفع التعديلات المحلية، واسحب تعديلات الأجهزة التانية ----
  for (const collection of ["companies", "invoices", "attachments"]) {
    pushed += await pushCollection(token, uid, collection, tombKeys);
    const result = await pullCollection(token, uid, collection, tombKeys, cursors[collection]);
    pulled += result.pulled;
    cursors[collection] = result.cursor;
  }

  await setSetting("cloud_cursors", cursors);
  await setSetting("last_sync_time", new Date().toISOString());
  await setSetting("last_sync_error", null);
  window.dispatchEvent(new CustomEvent("awlad:sync-done", { detail: { pushed, pulled, deleted } }));
  return { ok: true, pushed, pulled, deleted };
}

const FILE_KIND = { invoices: "invoices", attachments: "attachments" };

/** رفع: السجلات المحلية اللي لسه ما اتزامنتش بس. */
async function pushCollection(token, uid, collection, tombKeys) {
  const localAll = await dbGetAll(collection);
  let pushed = 0;
  for (const local of localAll) {
    if (!isDirty(local)) continue;
    if (tombKeys.has(`${ENTITY_OF[collection]}:${local.id}`)) continue;
    const record = { ...local };
    if (!record.updated_at) record.updated_at = record.created_at || new Date().toISOString();
    // حماية من الكتابة فوق نسخة أحدث على السحابة (مثلاً موبايل تاني
    // لسه رابط وعنده نسخة أقدم): الأحدث يكسب، والسحب هيجيب الأحدث.
    const remote = await getRemote(token, uid, collection, record.id);
    if (remote && timeOf(remote) > timeOf(record)) continue;

    let storagePath = record.storage_path || null;
    if (FILE_KIND[collection] && record.file_blob) {
      // ما نرفعش الصورة تاني لو اللي اتزامن قبل كده هو نفس الملف
      const fileAlreadySynced = storagePath &&
        Number(record.synced_file_size) === Number(record.file_blob.size);
      if (!fileAlreadySynced) {
        storagePath = await uploadFile(token, uid, FILE_KIND[collection], record.id, record.file_blob);
      }
    }
    const { file_blob, synced_file_size, ...payload } = record;
    await putRemote(token, uid, collection, record.id, {
      ...payload, sync_status: "synced", storage_path: storagePath,
    });
    await dbPut(collection, {
      ...record, sync_status: "synced", storage_path: storagePath,
      synced_file_size: record.file_blob ? record.file_blob.size : (synced_file_size ?? null),
    });
    pushed++;
  }
  return pushed;
}

/** تنزيل: اللي اتغيّر على السحابة من آخر مرة بس. الأحدث يكسب. */
async function pullCollection(token, uid, collection, tombKeys, cursor) {
  const remoteChanged = await queryChanged(token, uid, collection, cursor);
  let pulled = 0;
  let nextCursor = cursor;
  for (const remote of remoteChanged) {
    if (remote.synced_at && remote.synced_at > nextCursor) nextCursor = remote.synced_at;
    if (!remote.id || tombKeys.has(`${ENTITY_OF[collection]}:${remote.id}`)) continue;
    const local = await dbGet(collection, remote.id);
    // المحلي أحدث أو مساوي ومفيش تعديل معلّق: مفيش حاجة تنزل.
    // (ده بيغطي كمان سجلاتنا إحنا اللي لسه رافعينها.)
    if (local && timeOf(local) >= timeOf(remote)) continue;

    const record = { ...remote, sync_status: "synced" };
    if (FILE_KIND[collection]) {
      if (remote.storage_path) {
        const needDownload = !local?.file_blob ||
          Number(local.file_size) !== Number(remote.file_size);
        record.file_blob = needDownload
          ? await downloadFile(token, uid, remote.storage_path, remote.file_type, remote.file_name)
          : local.file_blob;
        record.synced_file_size = record.file_blob ? record.file_blob.size : null;
        if (record.file_blob) {
          record.file_size = record.file_blob.size;
          record.file_type = record.file_blob.type || remote.file_type;
        }
      } else {
        record.file_blob = local?.file_blob || null;
        record.synced_file_size = local?.synced_file_size ?? null;
      }
    }
    await dbPut(collection, record);
    pulled++;
  }
  return { pulled, cursor: nextCursor };
}
