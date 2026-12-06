// =========================================================
// backup.js — independent local backup/restore (brief section 34).
//
// A backup is a normal .zip file:
//   data.json                 all companies / invoices / attachments (metadata)
//   files/invoices/<company>/…  the real invoice images / PDFs
//   files/attachments/…        extra attachments
//   اقرأني.txt                 a short explanation for a human
//
// Because the files inside are ordinary JPG/PDF files, the owner can open
// the .zip on any computer and still reach every invoice, even without
// this app. Importing MERGES (never wipes): a record is only replaced by
// a NEWER version of itself.
// =========================================================
import { dbGetAll, dbGet, dbPut, setSetting, getSetting } from "./db.js";
import { sanitizeText, validateFile, ALLOWED_FILE_TYPES } from "./security.js";
import { Zip, ZipPassThrough, ZipDeflate, unzipSync, strToU8, strFromU8 } from "./vendor/fflate.js";

const BACKUP_VERSION = 2;
const APP_ID = "Awlad Roshdy Manager";
const MAX_IMPORT_BYTES = 600 * 1024 * 1024;

// ------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------
function safePart(s, fallback) {
  const cleaned = (s || "")
    .toString()
    .replace(/[\/\\:*?"<>|\u0000-\u001F]/g, "-")
    .replace(/\.\.+/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  return cleaned || fallback;
}
function extOf(name, type) {
  const m = /\.([a-zA-Z0-9]{2,5})$/.exec(name || "");
  if (m) return m[1].toLowerCase();
  if (type === "application/pdf") return "pdf";
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  return "jpg";
}
function stripExt(name) { return (name || "file").replace(/\.[^.]+$/, ""); }

const README_TEXT = `نسخة احتياطية من تطبيق "أولاد رشدي Manager"
تاريخ النسخة: {DATE}

- ملف data.json فيه بيانات الشركات والفواتير.
- مجلد files فيه صور وملفات الفواتير الأصلية، مرتبة باسم الشركة.
- لاسترجاع النسخة: افتح التطبيق ← الإعدادات ← استيراد نسخة احتياطية، واختر هذا الملف.
- لا تعدّل أي ملف داخل هذه النسخة لو ناوي تستوردها.
`;

// ------------------------------------------------------------------
// status (used by the dashboard reminder + settings)
// ------------------------------------------------------------------
export async function getLastBackupTime() {
  return getSetting("last_backup_time", null);
}

export async function markBackupDone(bytes) {
  const now = new Date().toISOString();
  await setSetting("last_backup_time", now);
  if (bytes) await setSetting("last_backup_bytes", bytes);
  return now;
}

/** { hasData, lastBackup, daysSince, changesSince, needsBackup } */
export async function getBackupStatus() {
  const [companies, invoices, last] = await Promise.all([dbGetAll("companies"), dbGetAll("invoices"), getLastBackupTime()]);
  const all = [...companies, ...invoices];
  const hasData = all.length > 0;
  const lastMs = last ? new Date(last).getTime() : 0;
  const changesSince = all.filter((r) => {
    const t = new Date(r.updated_at || r.created_at || 0).getTime();
    return t > lastMs;
  }).length;
  const daysSince = last ? Math.floor((Date.now() - lastMs) / 86400000) : null;
  const needsBackup = hasData && (!last || (changesSince > 0 && daysSince >= 7));
  return { hasData, lastBackup: last, daysSince, changesSince, needsBackup };
}

// ------------------------------------------------------------------
// export
// ------------------------------------------------------------------
/**
 * Builds the backup .zip (as a Blob; the browser may keep large Blobs on
 * disk). Does NOT mark the backup as done — the caller does that only once
 * the user has actually saved/shared the file.
 */
export async function buildBackupZip({ includeFiles = true, onProgress } = {}) {
  const [companies, invoices, attachments] = await Promise.all([
    dbGetAll("companies"), dbGetAll("invoices"), dbGetAll("attachments"),
  ]);
  const companyName = Object.fromEntries(companies.map((c) => [c.id, c.company_name]));

  const fileEntries = []; // { path, blob }
  const invoicesOut = invoices.map((inv) => {
    const { file_blob, ...rest } = inv;
    let file_path = null;
    if (includeFiles && file_blob) {
      const ext = extOf(inv.file_name, inv.file_type);
      file_path = `files/invoices/${safePart(companyName[inv.company_id], "شركة")}/${safePart(stripExt(inv.file_name), "invoice")}__${inv.id.slice(0, 8)}.${ext}`;
      fileEntries.push({ path: file_path, blob: file_blob });
    }
    return { ...rest, file_path };
  });
  const attachmentsOut = attachments.map((a) => {
    const { file_blob, ...rest } = a;
    let file_path = null;
    if (includeFiles && file_blob) {
      const ext = extOf(a.file_name, a.file_type);
      file_path = `files/attachments/${(a.invoice_id || "x").slice(0, 8)}/${safePart(stripExt(a.file_name), "attachment")}__${a.id.slice(0, 8)}.${ext}`;
      fileEntries.push({ path: file_path, blob: file_blob });
    }
    return { ...rest, file_path };
  });

  const exportedAt = new Date().toISOString();
  const data = {
    app: APP_ID, backup_version: BACKUP_VERSION, exported_at: exportedAt,
    includes_files: includeFiles,
    companies, invoices: invoicesOut, attachments: attachmentsOut,
  };

  // Stream into a ZIP; periodically fold chunks into Blobs so memory stays modest.
  const parts = [];
  let buf = [], bufSize = 0;
  await new Promise(async (resolve, reject) => {
    try {
      const zip = new Zip((err, chunk, final) => {
        if (err) { reject(err); return; }
        buf.push(chunk); bufSize += chunk.length;
        if (bufSize > 8 * 1024 * 1024 || final) { parts.push(new Blob(buf)); buf = []; bufSize = 0; }
        if (final) resolve();
      });

      const readme = new ZipDeflate("اقرأني.txt", { level: 6 });
      zip.add(readme);
      readme.push(strToU8(README_TEXT.replace("{DATE}", exportedAt.slice(0, 10))), true);

      const json = new ZipDeflate("data.json", { level: 6 });
      zip.add(json);
      json.push(strToU8(JSON.stringify(data)), true);

      let done = 0;
      for (const f of fileEntries) {
        const entry = new ZipPassThrough(f.path); // images/PDFs are already compressed
        zip.add(entry);
        entry.push(new Uint8Array(await f.blob.arrayBuffer()), true);
        done++;
        onProgress?.(done, fileEntries.length);
      }
      zip.end();
    } catch (e) { reject(e); }
  });

  const blob = new Blob(parts, { type: "application/zip" });
  const stamp = exportedAt.slice(0, 10);
  return {
    blob,
    fileName: `AwladRoshdy-Backup-${stamp}${includeFiles ? "" : "-data-only"}.zip`,
    counts: { companies: companies.length, invoices: invoices.length, files: fileEntries.length },
  };
}

// ------------------------------------------------------------------
// import (validated + merge-safe)
// ------------------------------------------------------------------
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const isoOrNull = (v) => { if (v === null || v === undefined || v === "") return null; const d = new Date(v); return isNaN(d) ? null : d.toISOString(); };
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 1e12 ? n : 0; };

function normCompany(c) {
  if (!c || typeof c !== "object" || !ID_RE.test(c.id || "")) return null;
  const name = sanitizeText(c.company_name).slice(0, 120);
  if (!name) return null;
  const now = new Date().toISOString();
  const created = isoOrNull(c.created_at) || now;
  return {
    id: c.id, company_name: name,
    representative_name: sanitizeText(c.representative_name).slice(0, 80),
    phone: sanitizeText(c.phone).slice(0, 30), whatsapp: sanitizeText(c.whatsapp).slice(0, 30),
    address: sanitizeText(c.address).slice(0, 160), category: sanitizeText(c.category).slice(0, 40),
    notes: sanitizeText(c.notes).slice(0, 500), is_favorite: !!c.is_favorite,
    created_at: created, updated_at: isoOrNull(c.updated_at) || created,
    deleted_at: isoOrNull(c.deleted_at), sync_status: "local",
  };
}
function normInvoice(i) {
  if (!i || typeof i !== "object" || !ID_RE.test(i.id || "") || !ID_RE.test(i.company_id || "")) return null;
  const now = new Date().toISOString();
  const created = isoOrNull(i.created_at) || now;
  const out = {
    id: i.id, company_id: i.company_id,
    invoice_number: sanitizeText(i.invoice_number).slice(0, 40),
    invoice_date: isoOrNull(i.invoice_date) || created,
    upload_date: isoOrNull(i.upload_date) || created,
    subtotal: num(i.subtotal), tax: num(i.tax), total: num(i.total),
    notes: sanitizeText(i.notes).slice(0, 500),
    file_name: i.file_name ? sanitizeText(i.file_name).replace(/[\/\\]/g, "-").slice(0, 120) : null,
    file_type: ALLOWED_FILE_TYPES[i.file_type] ? i.file_type : null,
    file_size: num(i.file_size),
    ai_status: "not_processed", ocr_confidence: null,
    created_at: created, updated_at: isoOrNull(i.updated_at) || created,
    deleted_at: isoOrNull(i.deleted_at), sync_status: "local",
  };
  if (i.deleted_with_company && ID_RE.test(i.deleted_with_company)) out.deleted_with_company = i.deleted_with_company;
  return out;
}
function normAttachment(a) {
  if (!a || typeof a !== "object" || !ID_RE.test(a.id || "") || !ID_RE.test(a.invoice_id || "")) return null;
  return {
    id: a.id, invoice_id: a.invoice_id,
    file_name: sanitizeText(a.file_name).replace(/[\/\\]/g, "-").slice(0, 120) || "attachment",
    file_type: ALLOWED_FILE_TYPES[a.file_type] ? a.file_type : null,
    file_size: num(a.file_size), created_at: isoOrNull(a.created_at) || new Date().toISOString(), sync_status: "local",
  };
}

async function blobFromBytes(bytes, name, type) {
  if (!type || !ALLOWED_FILE_TYPES[type]) return null;
  const file = new File([bytes], name || "file", { type });
  const check = await validateFile(file); // same checks as a fresh upload (type + magic bytes + size)
  return check.ok ? file : null;
}
async function blobFromDataUrl(dataUrl) {
  try { return await (await fetch(dataUrl)).blob(); } catch { return null; }
}

export async function importBackup(file) {
  if (!file) throw new Error("لم يتم اختيار ملف");
  if (file.size > MAX_IMPORT_BYTES) throw new Error("حجم النسخة كبير جداً لهذا الجهاز. استخدم نسخة \"بيانات فقط\" أو قسّمها.");

  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;

  let data, files = {};
  try {
    if (isZip) {
      files = unzipSync(new Uint8Array(await file.arrayBuffer()));
      if (!files["data.json"]) throw new Error("no data.json");
      data = JSON.parse(strFromU8(files["data.json"]));
    } else {
      data = JSON.parse(await file.text()); // older v1 .json backups
    }
  } catch {
    throw new Error("ملف النسخة الاحتياطية غير صالح أو تالف");
  }
  if (!data || data.app !== APP_ID || !Array.isArray(data.companies)) throw new Error("هذا الملف ليس نسخة احتياطية من التطبيق");

  const summary = { companiesAdded: 0, companiesUpdated: 0, invoicesAdded: 0, invoicesUpdated: 0, unchanged: 0, filesSkipped: 0, invalid: 0 };

  for (const raw of data.companies) {
    const c = normCompany(raw);
    if (!c) { summary.invalid++; continue; }
    const existing = await dbGet("companies", c.id);
    if (!existing) { await dbPut("companies", c); summary.companiesAdded++; }
    else if (new Date(c.updated_at) > new Date(existing.updated_at || 0)) { await dbPut("companies", c); summary.companiesUpdated++; }
    else summary.unchanged++;
  }

  for (const raw of data.invoices || []) {
    const inv = normInvoice(raw);
    if (!inv) { summary.invalid++; continue; }
    const existing = await dbGet("invoices", inv.id);
    if (existing && !(new Date(inv.updated_at) > new Date(existing.updated_at || 0))) { summary.unchanged++; continue; }

    let blob = null;
    if (raw.file_path && files[raw.file_path]) blob = await blobFromBytes(files[raw.file_path], inv.file_name, inv.file_type);
    else if (raw.file_data) { // v1 format: base64 data URL
      const b = await blobFromDataUrl(raw.file_data);
      blob = b ? await blobFromBytes(new Uint8Array(await b.arrayBuffer()), inv.file_name, inv.file_type || b.type) : null;
    }
    if ((raw.file_path || raw.file_data) && !blob) summary.filesSkipped++;

    inv.file_blob = blob || (existing ? existing.file_blob : null) || null;
    if (blob) { inv.file_type = blob.type; inv.file_size = blob.size; }
    await dbPut("invoices", inv);
    existing ? summary.invoicesUpdated++ : summary.invoicesAdded++;
  }

  for (const raw of data.attachments || []) {
    const a = normAttachment(raw);
    if (!a) { summary.invalid++; continue; }
    if (await dbGet("attachments", a.id)) continue; // attachments never change once saved
    let blob = null;
    if (raw.file_path && files[raw.file_path]) blob = await blobFromBytes(files[raw.file_path], a.file_name, a.file_type);
    else if (raw.file_data) {
      const b = await blobFromDataUrl(raw.file_data);
      blob = b ? await blobFromBytes(new Uint8Array(await b.arrayBuffer()), a.file_name, a.file_type || b.type) : null;
    }
    if (!blob) { summary.filesSkipped++; continue; }
    a.file_blob = blob; a.file_type = blob.type; a.file_size = blob.size;
    await dbPut("attachments", a);
  }
  return summary;
}
