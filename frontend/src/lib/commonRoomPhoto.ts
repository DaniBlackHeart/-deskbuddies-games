// Shrinks a picked picture before it is sent: long side 1600 px, saved again as JPEG. Re-saving through a canvas
// also drops the hidden data in a phone photo (location, camera). The server checks it again and never
// trusts what the browser says. Nothing is uploaded until the member presses Post.

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export const PHOTO_ALT_MAX = 120;

export type PreparedPhoto = { base64: string; previewUrl: string; width: number; height: number };

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error("read"));
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(",") + 1));
    };
    r.readAsDataURL(blob);
  });
}

/** Returns the shrunk picture, or an error message a member can act on. */
export async function preparePhoto(file: File): Promise<{ photo: PreparedPhoto } | { error: string }> {
  if (!file.type.startsWith("image/")) return { error: "That file is not a picture. Pick a photo from your device." };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { error: "This browser could not open that picture. Try a JPG or PNG." };
  }
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) { bitmap.close(); return { error: "This browser could not prepare the picture." }; }
  ctx.fillStyle = "#ffffff"; // a transparent PNG becomes white, not black
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  let blob: Blob | null = null;
  for (const q of [0.85, 0.72, 0.6]) {
    blob = await toBlob(canvas, q);
    if (blob && blob.size <= PHOTO_MAX_BYTES) break;
  }
  if (!blob || blob.size > PHOTO_MAX_BYTES) return { error: "That picture is too big even after shrinking. Try another one." };
  return { photo: { base64: await blobToBase64(blob), previewUrl: URL.createObjectURL(blob), width, height } };
}
