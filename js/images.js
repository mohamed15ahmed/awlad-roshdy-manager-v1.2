// =========================================================
// images.js — shrink phone photos before they are stored.
//
// A typical phone photo is 3–8 MB. Invoices stay perfectly readable at
// ~2000px on the long side, which is usually 250–600 KB. This keeps the
// device's storage (and the backup file) many times smaller.
//
// Rules:
//  - Only real images are touched (PDFs pass through unchanged).
//  - Small images are left exactly as they are (no needless quality loss).
//  - If anything goes wrong (e.g. the browser can't decode a HEIC file),
//    the ORIGINAL file is returned — we never lose or block an invoice
//    because compression failed.
// =========================================================

const MAX_SIDE = 2000;           // px, long side
const JPEG_QUALITY = 0.82;
const SKIP_IF_SMALLER_THAN = 600 * 1024; // bytes

async function decode(file) {
  // createImageBitmap honours EXIF rotation in modern browsers.
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { /* fall through to <img> decoding */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

/** Returns a File (compressed JPEG) or the original file when no change is needed/possible. */
export async function compressImageIfNeeded(file) {
  try {
    if (!file || !(file.type || "").startsWith("image/")) return file;

    const bitmap = await decode(file);
    const w = bitmap.width, h = bitmap.height;
    const longSide = Math.max(w, h);

    if (file.size <= SKIP_IF_SMALLER_THAN && longSide <= MAX_SIDE) {
      bitmap.close?.();
      return file;
    }

    const scale = longSide > MAX_SIDE ? MAX_SIDE / longSide : 1;
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement("canvas");
    canvas.width = cw; canvas.height = ch;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; // flatten transparency (PNG) onto white
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(bitmap, 0, 0, cw, ch);
    bitmap.close?.();

    const blob = await canvasToBlob(canvas, "image/jpeg", JPEG_QUALITY);
    canvas.width = canvas.height = 0; // release memory early

    if (!blob || blob.size === 0 || blob.size >= file.size) return file; // not worth it

    const baseName = (file.name || "invoice").replace(/\.[^.]+$/, "");
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } catch (err) {
    console.warn("Image compression skipped:", err);
    return file;
  }
}
