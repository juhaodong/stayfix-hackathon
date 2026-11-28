import { t } from "./i18n";
/** A photo ready to send: a data URL, small enough for a chat message. */
export type PendingPhoto = { mediaType: string; url: string };

const MAX_SIDE = 1600;
const MAX_BYTES = 5 * 1024 * 1024;

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * Phone photos are 3–10 MB; the team needs to see an error code, not every pixel. Scale to at most
 * 1600 px and re-encode as JPEG (~200–400 KB). If the browser can't decode it (e.g. HEIC on
 * desktop), send the original when it's small enough.
 */
export async function shrinkPhoto(file: File): Promise<PendingPhoto> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (blob) return { mediaType: "image/jpeg", url: await readAsDataUrl(blob) };
  } catch {
    // fall through to the original file
  }
  if (file.size > MAX_BYTES) throw new Error(t("photoTooLarge"));
  return { mediaType: file.type || "image/jpeg", url: await readAsDataUrl(file) };
}
