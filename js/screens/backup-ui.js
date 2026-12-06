import { h, toast, bytesToSize, ICONS } from "../utils.js";
import { buildBackupZip, markBackupDone } from "../backup.js";
import { openSheet, closeSheet } from "./ui-helpers.js";

/**
 * Two-step on purpose: (1) build the file, (2) show "save / share" buttons.
 * Phones only allow the share sheet right after a tap, and building a big
 * backup can take a few seconds — so the actual share happens on a fresh tap.
 * The backup is only recorded as "done" once the user has saved or shared it.
 */
export async function startBackupFlow({ includeFiles = true, onDone } = {}) {
  const progressText = h("p", { style: { fontSize: "13px", color: "var(--c-text-muted)", margin: "0 0 12px" } }, "جاري تجهيز النسخة الاحتياطية...");
  const bar = h("div", { class: "progress-bar" }, [h("div", { style: { width: "5%" } })]);
  openSheet(h("div", {}, [h("h2", {}, "نسخة احتياطية"), progressText, bar]));

  let result;
  try {
    result = await buildBackupZip({
      includeFiles,
      onProgress: (done, total) => {
        bar.firstChild.style.width = Math.max(5, Math.round((done / total) * 100)) + "%";
        progressText.textContent = `جاري تجهيز الملفات... ${done} / ${total}`;
      },
    });
  } catch (err) {
    console.error(err);
    closeSheet();
    toast("تعذر تجهيز النسخة الاحتياطية. حاول مرة أخرى.", "error");
    return;
  }

  const { blob, fileName, counts } = result;
  const file = new File([blob], fileName, { type: "application/zip" });
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share);

  async function finish() {
    await markBackupDone(blob.size);
    closeSheet();
    toast("تم حفظ النسخة الاحتياطية ✓", "success");
    onDone?.();
  }

  const buttons = [];
  if (canShare) {
    buttons.push(h("button", {
      class: "btn btn-primary", attrs: { type: "button" },
      on: { click: async () => {
        try { await navigator.share({ files: [file], title: "نسخة احتياطية — أولاد رشدي" }); await finish(); }
        catch (e) { if (e && e.name !== "AbortError") toast("تعذرت المشاركة، جرّب التنزيل.", "error"); }
      } },
    }, [h("span", { trustedHtml: ICONS.share }), " حفظ / مشاركة (Google Drive، واتساب...)"]));
  }
  buttons.push(h("button", {
    class: canShare ? "btn btn-outline" : "btn btn-primary", attrs: { type: "button" },
    on: { click: async () => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      await finish();
    } },
  }, [h("span", { trustedHtml: ICONS.download }), " تنزيل على الجهاز"]));
  buttons.push(h("button", { class: "btn btn-text", attrs: { type: "button" }, on: { click: closeSheet } }, "إغلاق"));

  openSheet(h("div", {}, [
    h("h2", {}, "النسخة جاهزة ✓"),
    h("p", { style: { fontSize: "13px", color: "var(--c-text-muted)", margin: "0 0 4px" } },
      `${counts.companies} شركة، ${counts.invoices} فاتورة، ${counts.files} ملف — الحجم ${bytesToSize(blob.size)}`),
    h("p", { style: { fontSize: "12px", color: "var(--c-text-muted)", margin: "0 0 14px" } },
      "احفظها في مكان خارج الموبايل (Google Drive أو أرسلها لنفسك) — لأن النسخة اللي على نفس الجهاز مش بتحميك لو الجهاز ضاع."),
    h("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } }, buttons),
  ]));
}
