// =========================================================
// firebase-init.js — توافق مع الكود القديم.
// الإعداد الحقيقي بقى في js/cloud-config.js والتنفيذ في js/cloud.js
// (Firebase REST من غير مكتبات خارجية). الملف ده موجود بس عشان
// الاستيرادات القديمة تفضل شغالة.
// =========================================================
import { isCloudConfigured } from "./cloud-config.js";
import { getSetting } from "./db.js";

export function isFirebaseConfigured() {
  return isCloudConfigured();
}

export async function initFirebase() {
  return isCloudConfigured();
}

export async function getLastSyncTime() {
  return getSetting("last_sync_time", null);
}
