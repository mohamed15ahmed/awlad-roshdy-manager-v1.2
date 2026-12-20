// =========================================================
// sync.js — نقطة النداء الموحّدة للمزامنة.
// أي إنشاء/تعديل/حذف بينادي enqueueOperation، وهي بتطلب مزامنة
// سحابية (js/cloud.js) بعد ثواني لو السحابة مفعّلة ومربوطة.
// من غير سحابة: ما بيحصلش حاجة، والبيانات محلية زي ما هي.
// =========================================================
import { dbGetAll } from "./db.js";
import { isCloudConfigured } from "./cloud-config.js";

export const OP_TYPES = {
  CREATE_COMPANY: "CREATE_COMPANY", UPDATE_COMPANY: "UPDATE_COMPANY", DELETE_COMPANY: "DELETE_COMPANY",
  CREATE_INVOICE: "CREATE_INVOICE", UPDATE_INVOICE: "UPDATE_INVOICE", DELETE_INVOICE: "DELETE_INVOICE",
  UPLOAD_FILE: "UPLOAD_FILE", DELETE_FILE: "DELETE_FILE",
};

export async function enqueueOperation() {
  if (!isCloudConfigured()) return null;
  // app.js بيسمع الحدث ده وبيعمل مزامنة بعد مهلة قصيرة (debounce)
  // عشان كذا تعديل ورا بعض يبقوا مزامنة واحدة.
  window.dispatchEvent(new CustomEvent("awlad:data-changed"));
  return null;
}

export async function getQueueSummary() {
  const [companies, invoices, attachments] = await Promise.all([
    dbGetAll("companies"), dbGetAll("invoices"), dbGetAll("attachments"),
  ]);
  const pending = [...companies, ...invoices, ...attachments]
    .filter((r) => r.sync_status !== "synced").length;
  return { total: pending, queued: pending, failed: 0, syncing: 0 };
}

export async function processQueue() {
  const { syncNow } = await import("./cloud.js");
  return syncNow();
}

export async function retryFailed() {
  return processQueue();
}

export async function clearDoneQueueItems() { /* مفيش طابور محلي في v1.3 */ }
