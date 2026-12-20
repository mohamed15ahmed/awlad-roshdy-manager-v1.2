// =========================================================
// companies.js — supplier company CRUD (brief sections 14-16).
// =========================================================
import { dbPut, dbGet, dbGetAll, dbGetAllByIndex, dbDelete, addAuditLog, addTombstone } from "./db.js";
import { uuid, nowIso, isValidPhone } from "./utils.js";
import { sanitizeText } from "./security.js";
import { enqueueOperation, OP_TYPES } from "./sync.js";
import { purgeInvoice } from "./invoices.js";

export async function listCompanies({ includeDeleted = false } = {}) {
  const all = await dbGetAll("companies");
  return all.filter((c) => includeDeleted || !c.deleted_at).sort((a, b) => (a.company_name || "").localeCompare(b.company_name || "", "ar"));
}

export async function getCompany(id) {
  return dbGet("companies", id);
}

export function validateCompany(data) {
  const errors = {};
  if (!sanitizeText(data.company_name)) errors.company_name = "company_required";
  if (data.phone && !isValidPhone(data.phone)) errors.phone = "phone_invalid";
  if (data.whatsapp && !isValidPhone(data.whatsapp)) errors.whatsapp = "phone_invalid";
  return errors;
}

export async function findPossibleDuplicate(name, excludeId = null) {
  const normalized = sanitizeText(name).toLowerCase().replace(/\s+/g, "");
  if (!normalized) return null;
  const all = await listCompanies();
  return all.find((c) => c.id !== excludeId && (c.company_name || "").toLowerCase().replace(/\s+/g, "") === normalized) || null;
}

export async function createCompany(data) {
  const now = nowIso();
  const company = {
    id: uuid(),
    company_name: sanitizeText(data.company_name),
    representative_name: sanitizeText(data.representative_name),
    phone: sanitizeText(data.phone),
    whatsapp: sanitizeText(data.whatsapp),
    address: sanitizeText(data.address),
    category: sanitizeText(data.category),
    notes: sanitizeText(data.notes),
    is_favorite: !!data.is_favorite,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    sync_status: "local", // Local Only until synced
  };
  await dbPut("companies", company);
  await enqueueOperation(OP_TYPES.CREATE_COMPANY, "company", company.id, company);
  await addAuditLog("CREATE_COMPANY", "company", company.id);
  return company;
}

export async function updateCompany(id, data) {
  const existing = await dbGet("companies", id);
  if (!existing) throw new Error("Company not found");
  const updated = {
    ...existing,
    company_name: sanitizeText(data.company_name),
    representative_name: sanitizeText(data.representative_name),
    phone: sanitizeText(data.phone),
    whatsapp: sanitizeText(data.whatsapp),
    address: sanitizeText(data.address),
    category: sanitizeText(data.category),
    notes: sanitizeText(data.notes),
    is_favorite: !!data.is_favorite,
    updated_at: nowIso(),
    sync_status: "pending",
  };
  await dbPut("companies", updated);
  await enqueueOperation(OP_TYPES.UPDATE_COMPANY, "company", id, updated);
  await addAuditLog("UPDATE_COMPANY", "company", id);
  return updated;
}

export async function toggleFavorite(id) {
  const c = await dbGet("companies", id);
  if (!c) return null;
  c.is_favorite = !c.is_favorite;
  c.updated_at = nowIso();
  c.sync_status = "pending";
  await dbPut("companies", c);
  await enqueueOperation(OP_TYPES.UPDATE_COMPANY, "company", id, {});
  return c;
}

/** How many (non-trashed) invoices belong to this company — shown in the delete confirmation. */
export async function countActiveInvoices(companyId) {
  const invs = await dbGetAllByIndex("invoices", "company_id", companyId);
  return invs.filter((i) => !i.deleted_at).length;
}

/**
 * Moves a company to Trash. Its invoices go to Trash WITH it (so they never
 * show up in lists as orphans with a missing company), and are restored
 * together with it. Nothing is permanently deleted here.
 */
export async function softDeleteCompany(id) {
  const c = await dbGet("companies", id);
  if (!c) return null;
  const now = nowIso();
  c.deleted_at = now;
  c.sync_status = "pending";
  await dbPut("companies", c);

  const invs = await dbGetAllByIndex("invoices", "company_id", id);
  for (const inv of invs) {
    if (inv.deleted_at) continue; // already in trash on its own — leave as is
    inv.deleted_at = now;
    inv.deleted_with_company = id;
    inv.updated_at = now;
    inv.sync_status = "pending";
    await dbPut("invoices", inv);
  }
  await enqueueOperation(OP_TYPES.DELETE_COMPANY, "company", id, {});
  await addAuditLog("DELETE_COMPANY", "company", id);
  return c;
}


export async function restoreCompany(id) {
  const c = await dbGet("companies", id);
  if (!c) return null;
  c.deleted_at = null;
  c.sync_status = "pending";
  await dbPut("companies", c);

  const invs = await dbGetAllByIndex("invoices", "company_id", id);
  for (const inv of invs) {
    if (inv.deleted_with_company === id) {
      inv.deleted_at = null;
      delete inv.deleted_with_company;
      inv.updated_at = nowIso();
      inv.sync_status = "pending";
      await dbPut("invoices", inv);
    }
  }
  await enqueueOperation(OP_TYPES.UPDATE_COMPANY, "company", id, {});
  await addAuditLog("RESTORE_COMPANY", "company", id);
  return c;
}

/** Permanent delete (Trash only, after explicit confirmation): the company and everything that belongs to it. */
export async function purgeCompany(id) {
  const invs = await dbGetAllByIndex("invoices", "company_id", id);
  for (const inv of invs) await purgeInvoice(inv.id);
  await dbDelete("companies", id);
  await addTombstone("company", id);
  await enqueueOperation(OP_TYPES.DELETE_COMPANY, "company", id, {});
  await addAuditLog("PURGE_COMPANY", "company", id);
}

export function searchCompaniesLocal(list, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return list;
  return list.filter((c) =>
    (c.company_name || "").toLowerCase().includes(q) ||
    (c.representative_name || "").toLowerCase().includes(q) ||
    (c.phone || "").includes(q) ||
    (c.category || "").toLowerCase().includes(q)
  );
}

export const CATEGORIES = ["مشروبات", "ألبان", "مجمدات", "منظفات", "حلويات", "أدوات منزلية", "مياه", "أغذية", "أخرى"];
