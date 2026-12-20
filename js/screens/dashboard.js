import { h, mount, formatCurrency, formatDateDisplay, bytesToSize, ICONS } from "../utils.js";
import { t } from "../i18n.js";
import { computeStats, listInvoices } from "../invoices.js";
import { listCompanies } from "../companies.js";
import { estimateStorageUsage } from "../db.js";
import { getBackupStatus } from "../backup.js";
import { hasRecoveryKey } from "../auth.js";
import { syncBadge } from "./sync-badge.js";
import { startBackupFlow } from "./backup-ui.js";
import { showRecoveryKeySheet } from "./auth.js";
import { getCloudStatus, syncNow } from "../cloud.js";

function greeting() {
  const h24 = new Date().getHours();
  if (h24 < 12) return t("good_morning");
  if (h24 < 18) return t("good_afternoon");
  return t("good_evening");
}

export async function renderDashboard(container, navigate) {
  mount(container, h("div", {}, [
    h("div", { class: "skeleton", style: { height: "18px", width: "140px", margin: "10px 0" } }),
    h("div", { class: "stat-grid" }, Array.from({ length: 4 }, () => h("div", { class: "skeleton", style: { height: "72px" } }))),
  ]));

  const [stats, companies, invoices, storageEst, backup, recoveryOk, cloud] = await Promise.all([
    computeStats(), listCompanies(), listInvoices(), estimateStorageUsage(), getBackupStatus(), hasRecoveryKey(), getCloudStatus(),
  ]);

  const companiesById = Object.fromEntries(companies.map((c) => [c.id, c]));
  const recent = invoices.slice(0, 5);
  const redraw = () => renderDashboard(container, navigate);

  // ---- things the owner should act on ----
  const alerts = [];
  if (backup.needsBackup) {
    const msg = backup.lastBackup
      ? `آخر نسخة احتياطية من ${backup.daysSince} يوم، وفيه ${backup.changesSince} تعديل جديد بعدها.`
      : "لسه ما عملتش أي نسخة احتياطية. لو الموبايل ضاع أو اتمسح، البيانات هتروح.";
    alerts.push(h("div", { class: "banner warning", style: { flexDirection: "column", alignItems: "stretch", gap: "8px" } }, [
      h("div", {}, "⚠ " + msg),
      h("button", { class: "btn btn-secondary", style: { padding: "10px" }, attrs: { type: "button" }, on: { click: () => startBackupFlow({ onDone: redraw }) } }, "حفظ نسخة احتياطية الآن"),
    ]));
  }
  if (!recoveryOk) {
    alerts.push(h("div", { class: "banner info", style: { flexDirection: "column", alignItems: "stretch", gap: "8px" } }, [
      h("div", {}, "🔑 لم تنشئ مفتاح استرجاع كلمة المرور بعد. من غيره، لو نسيت الباسورد مفيش طريقة لاسترجاع البيانات."),
      h("button", { class: "btn btn-outline", style: { padding: "10px" }, attrs: { type: "button" }, on: { click: () => showRecoveryKeySheet({ requirePassword: true, onDone: redraw }) } }, "إنشاء مفتاح الاسترجاع"),
    ]));
  }
  // حالة المزامنة: تنبيه بس لو فيه حاجة محتاجة فعل (مش مربوط / فشلت).
  // لو كل حاجة متزامنة، ما نزعجش صاحب المحل بأي رسالة.
  if (cloud.configured && !cloud.linked) {
    alerts.push(h("div", { class: "banner info", style: { flexDirection: "column", alignItems: "stretch", gap: "8px" } }, [
      h("div", {}, "☁️ المزامنة السحابية مفعّلة بس الجهاز ده لسه مش مربوط، فبياناته مش هتوصل للموبايلات التانية."),
      h("button", { class: "btn btn-outline", style: { padding: "10px" }, attrs: { type: "button" }, on: { click: () => navigate("#/settings") } }, "ربط الجهاز من الإعدادات"),
    ]));
  } else if (cloud.linked && cloud.lastError) {
    alerts.push(h("div", { class: "banner warning", style: { flexDirection: "column", alignItems: "stretch", gap: "8px" } }, [
      h("div", {}, `⚠ المزامنة وقفت: ${cloud.lastError}`),
      h("button", { class: "btn btn-secondary", style: { padding: "10px" }, attrs: { type: "button" }, on: { click: async () => { await syncNow(); redraw(); } } }, "حاول المزامنة تاني"),
    ]));
  }
  if (storageEst.quota && storageEst.usage / storageEst.quota > 0.8) {
    alerts.push(h("div", { class: "banner warning" }, "⚠ " + t("alert_low_storage") + " — خد نسخة احتياطية وامسح الفواتير القديمة اللي مش محتاجها."));
  }

  const lastBackupText = backup.lastBackup ? formatDateDisplay(backup.lastBackup) : "لم يتم بعد";

  const node = h("div", {}, [
    h("div", { style: { margin: "10px 0 2px" } }, [
      h("div", { style: { fontSize: "13px", color: "var(--c-text-muted)" } }, greeting()),
      h("div", { style: { fontSize: "16px", fontWeight: "700" } }, t("app_name") + " " + t("app_manager")),
    ]),
    ...alerts,

    h("div", { class: "stat-grid" }, [
      statCard(stats.totalCompanies, t("stat_companies")),
      statCard(stats.totalInvoices, t("stat_invoices")),
      statCard(stats.invoicesThisMonth, t("stat_invoices_month")),
      statCard(formatCurrency(stats.totalPurchasesMonth), t("stat_purchases_month")),
      statCard(lastBackupText, "آخر نسخة احتياطية"),
      statCard(bytesToSize(storageEst.usage), t("stat_storage")),
    ]),

    h("div", { class: "section-heading" }, [h("h2", {}, "إجراءات سريعة")]),
    h("div", { class: "quick-actions" }, [
      quickBtn("building", t("quick_add_company"), () => navigate("#/companies/new")),
      quickBtn("invoice", t("quick_add_invoice"), () => navigate("#/invoices/new")),
      quickBtn("camera", t("quick_scan_invoice"), () => navigate("#/invoices/new?capture=1")),
      quickBtn("search", t("quick_search"), () => navigate("#/search")),
    ]),

    h("div", { class: "section-heading" }, [
      h("h2", {}, t("recent_invoices")),
      recent.length ? h("button", { class: "link-btn", on: { click: () => navigate("#/invoices") } }, t("view_all")) : null,
    ]),
    recent.length
      ? h("div", {}, recent.map((inv) => invoiceRow(inv, companiesById[inv.company_id], navigate)))
      : h("div", { class: "empty-state card" }, [
          h("div", { class: "emoji" }, "🧾"),
          h("h3", {}, t("no_invoices_title")),
          h("p", {}, t("no_invoices_sub")),
          h("button", { class: "btn btn-primary", on: { click: () => navigate("#/invoices/new") } }, t("add_invoice")),
        ]),
  ]);

  mount(container, node);
}

function statCard(value, label) {
  return h("div", { class: "card stat-card" }, [
    h("div", { class: "stat-value" }, String(value)),
    h("div", { class: "stat-label" }, label),
  ]);
}

function quickBtn(icon, label, onClick) {
  return h("button", { on: { click: onClick } }, [
    h("span", { trustedHtml: ICONS[icon] || "" }),
    h("span", {}, label),
  ]);
}

function invoiceRow(inv, company, navigate) {
  return h("div", { class: "invoice-card", on: { click: () => navigate(`#/invoices/${inv.id}`) } }, [
    h("div", { class: "invoice-thumb" }, thumbContent(inv)),
    h("div", { class: "grow" }, [
      h("h3", {}, company?.company_name || "—"),
      h("div", { class: "meta" }, `${inv.invoice_number ? "#" + inv.invoice_number + " · " : ""}${formatDateDisplay(inv.invoice_date)}`),
      syncBadge(inv.sync_status),
    ]),
    h("div", { class: "amount" }, formatCurrency(inv.total)),
  ]);
}

function thumbContent(inv) {
  if (inv.file_blob && inv.file_type?.startsWith("image/")) {
    const img = h("img", { attrs: { alt: "" } });
    const url = URL.createObjectURL(inv.file_blob);
    img.src = url;
    img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
    return img;
  }
  return h("span", { trustedHtml: ICONS.file });
}
