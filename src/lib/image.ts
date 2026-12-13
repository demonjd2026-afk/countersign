/**
 * Browser-side file preparation. Runs before anything is uploaded:
 *  - photos are re-encoded (which also strips EXIF data such as GPS position) and downscaled
 *  - a focus score and a perceptual hash are computed from the pixels
 *  - a SHA-256 of the original bytes identifies exact re-uploads
 */

export interface Prepared {
  upload: Blob;
  mime: string;
  sha256: string;
  dhash: string | null;
  sharpness: number | null;
}

const MAX_EDGE = 2200;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function grey(source: CanvasImageSource, w: number, h: number): Float32Array {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
  return out;
}

/** Variance of the Laplacian: sharp text has strong edges, a blurred photo does not. */
export function laplacianVariance(px: Float32Array, w: number, h: number): number {
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = px[i - w]! + px[i + w]! + px[i - 1]! + px[i + 1]! - 4 * px[i]!;
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/** Difference hash: 64 bits saying whether each pixel is brighter than its right-hand neighbour. */
export function dHash(px: Float32Array): string {
  let hex = "";
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (px[y * 9 + x]! > px[y * 9 + x + 1]! ? 1 : 0);
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** Average blocks of pixels down to a tiny grid. Done by hand because canvas downscaling this far aliases. */
export function boxDownscale(px: Float32Array, w: number, h: number, outW: number, outH: number): Float32Array {
  const out = new Float32Array(outW * outH);
  for (let oy = 0; oy < outH; oy++) {
    const y0 = Math.floor((oy * h) / outH);
    const y1 = Math.max(y0 + 1, Math.floor(((oy + 1) * h) / outH));
    for (let ox = 0; ox < outW; ox++) {
      const x0 = Math.floor((ox * w) / outW);
      const x1 = Math.max(x0 + 1, Math.floor(((ox + 1) * w) / outW));
      let sum = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += px[y * w + x]!;
      out[oy * outW + ox] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

export async function prepareFile(file: File): Promise<Prepared> {
  const sha256 = await sha256Hex(file);
  if (file.type === "application/pdf") {
    if (file.size > MAX_FILE_BYTES) throw new Error("This PDF is larger than 4 MB.");
    return { upload: file, mime: file.type, sha256, dhash: null, sharpness: null };
  }
  // Any image the browser can decode is accepted (it is re-encoded to JPEG below), so an
  // iPhone HEIC photo works in Safari and gets a clear message elsewhere.
  const heic = /heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
  if (!file.type.startsWith("image/") && !heic) throw new Error("Only images (JPG, PNG, WebP) and PDF files can be read.");
  if (file.size > 25 * 1024 * 1024) throw new Error("This image is larger than 25 MB.");

  let bitmap: ImageBitmap;
  try {
    // Older Safari and Firefox reject the options argument; they apply EXIF rotation by default.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  } catch {
    throw new Error(
      heic
        ? "This browser cannot open HEIC photos. Share the photo as JPG (or take a screenshot of it) and add that."
        : "This image could not be opened. It may be damaged or in a format this browser cannot read.",
    );
  }
  if (bitmap.width < 80 || bitmap.height < 80) {
    bitmap.close();
    throw new Error("This image is too small to be a readable receipt.");
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const upload = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("This image could not be prepared."))), "image/jpeg", 0.9),
  );

  // Focus is measured at a fixed width so the score means the same for every photo.
  const fw = 512;
  const fh = Math.max(3, Math.round((bitmap.height / bitmap.width) * fw));
  const focusPixels = grey(bitmap, fw, fh);
  const sharpness = laplacianVariance(focusPixels, fw, fh);
  const dhash = dHash(boxDownscale(focusPixels, fw, fh, 9, 8));
  bitmap.close();
  return { upload, mime: "image/jpeg", sha256, dhash, sharpness };
}
