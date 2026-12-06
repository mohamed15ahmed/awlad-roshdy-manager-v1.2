import { h, mount, toast, formatDateDisplay, formatCurrency, ICONS } from "../utils.js";
import { t } from "../i18n.js";
import { listCompanies, restoreCompany, purgeCompany } from "../companies.js";
import { listInvoices, restoreInvoice, purgeInvoice } from "../invoices.js";
import { openConfirmSheet } from "./ui-helpers.js";

export async function renderTrashScreen(container, navigate) {
  const [companies, invoices] = await Promise.all([
    listCompanies({ includeDeleted: true }), listInvoices({ includeDeleted: true }),
  ]);
  const deletedCompanies = companies.filter((c) => c.deleted_at);
  const companiesById = Object.fromEntries(companies.map((c) => [c.id, c]));
  const deletedInvoices = invoices.filter((i) => i.deleted_at);
  const redraw = () => renderTrashScreen(container, navigate);

  if (!deletedCompanies.length && !deletedInvoices.length) {
    mount(container, h("div", {}, [
      titleBar(navigate),
      h("div", { class: "empty-state" }, [h("div", { class: "emoji" }, "🗑️"), h("h3", {}, t("empty_trash_title"))]),
    ]));
    return;
  }

  const invoiceCountOf = (companyId) => invoices.filter((i) => i.company_id === companyId).length;

  const node = h("div", {}, [
    titleBar(navigate),
    deletedCompanies.length ? h("div", {}, [
      h("div", { class: "section-heading" }, [h("h2", {}, t("companies_title"))]),
      ...deletedCompanies.map((c) => {
        const n = invoiceCountOf(c.id);
        return trashRow(
          c.company_name + (n ? ` (${n} فاتورة)` : ""),
          formatDateDisplay(c.deleted_at),
          async () => { await restoreCompany(c.id); toast("تمت الاستعادة" + (n ? " مع فواتيرها" : ""), "success"); redraw(); },
          async () => {
            const ok = await openConfirmSheet(
              n ? `هيتم حذف الشركة و${n} فاتورة تخصها نهائياً، ومفيش رجوع. متابعة؟` : t("confirm_delete_forever"));
            if (ok) { await purgeCompany(c.id); toast(t("saved_success"), "success"); redraw(); }
          });
      }),
    ]) : null,
    deletedInvoices.length ? h("div", {}, [
      h("div", { class: "section-heading" }, [h("h2", {}, t("invoices_title"))]),
      ...deletedInvoices.map((inv) => {
        const company = companiesById[inv.company_id];
        const label = `${company?.company_name || "—"} — ${inv.invoice_number ? "#" + inv.invoice_number + " — " : ""}${formatCurrency(inv.total)}`;
        return trashRow(label, formatDateDisplay(inv.deleted_at),
          async () => {
            if (company && company.deleted_at) { toast("الشركة دي في سلة المحذوفات. استعيد الشركة الأول وهترجع معاها فواتيرها.", "warning"); return; }
            await restoreInvoice(inv.id); toast("تمت الاستعادة", "success"); redraw();
          },
          async () => {
            const ok = await openConfirmSheet(t("confirm_delete_forever"));
            if (ok) { await purgeInvoice(inv.id); toast(t("saved_success"), "success"); redraw(); }
          });
      }),
    ]) : null,
    h("p", { style: { fontSize: "11.5px", color: "var(--c-text-muted)", marginTop: "10px" } },
      "العناصر المحذوفة بتفضل هنا لحد ما تحذفها نهائياً بنفسك — مفيش حاجة بتتمسح تلقائياً."),
  ]);
  mount(container, node);
}

function titleBar(navigate) {
  return h("div", { class: "screen-title-bar" }, [
    h("button", { class: "back-btn", attrs: { "aria-label": "رجوع" }, trustedHtml: `<svg class="rtl-flip" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`, on: { click: () => navigate("#/settings") } }),
    h("h1", {}, t("trash_title")),
  ]);
}

function trashRow(title, deletedAt, onRestore, onDeleteForever) {
  return h("div", { class: "list-item", style: { cursor: "default" } }, [
    h("div", { style: { display: "flex", alignItems: "center", gap: "8px" } }, [
      h("span", { trustedHtml: ICONS.trash, style: { color: "var(--c-text-muted)" } }),
      h("div", { style: { flex: "1", minWidth: "0" } }, [
        h("div", { style: { fontSize: "13.5px" } }, title),
        h("div", { style: { fontSize: "11px", color: "var(--c-text-muted)" } }, "حُذف في " + deletedAt),
      ]),
      h("button", { class: "icon-link-btn", attrs: { title: t("restore"), "aria-label": t("restore") }, on: { click: onRestore } }, "↩"),
      h("button", { class: "icon-link-btn", attrs: { title: t("delete_forever"), "aria-label": t("delete_forever") }, style: { color: "var(--c-error)" }, on: { click: onDeleteForever } }, "✕"),
    ]),
  ]);
}
