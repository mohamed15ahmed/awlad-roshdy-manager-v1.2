import { h } from "../utils.js";
import { t } from "../i18n.js";
import { isFirebaseConfigured } from "../firebase-init.js";

const CLASSES = { local: "local", pending: "pending", syncing: "syncing", synced: "synced", failed: "failed", deleted: "deleted" };
export function syncClass(status) { return CLASSES[status] || "local"; }
export function syncLabel(status) {
  return { local: t("sync_local"), pending: t("sync_pending"), syncing: t("sync_syncing"), synced: t("sync_synced"), failed: t("sync_failed"), deleted: t("sync_deleted") }[status] || t("sync_local");
}
/** A sync badge — but only when cloud sync exists. In local-only mode every record would just say "local", which is noise. */
export function syncBadge(status) {
  if (!isFirebaseConfigured()) return null;
  return h("span", { class: `sync-badge ${syncClass(status)}` }, syncLabel(status));
}
