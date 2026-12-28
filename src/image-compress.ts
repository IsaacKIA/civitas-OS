/**
 * CIVITAS ESTATE & MAINTENANCE — MOBILE FIELD PHOTO OPTIMIZER
 * Resizes and compresses smartphone inspection/receipt photos client-side
 * before Supabase upload so field teams on Ghana 3G/4G mobile data upload
 * 1–6 photos in seconds instead of megabytes timing out.
 */

export interface CompressedPhotoResult {
  file: File;
  originalBytes: number;
  compressedBytes: number;
  wasCompressed: boolean;
}

const MAX_DIMENSION_PX = 1440;
const JPEG_QUALITY = 0.8;
const SKIP_BELOW_BYTES = 180 * 1024; // Already lightweight (<180 KB)

export async function compressImageForMobile(file: File): Promise<CompressedPhotoResult> {
  const originalBytes = file.size;

  // Pass through PDFs, non-images, SVGs, or already small files untouched
  if (
    typeof document === 'undefined' ||
    !file.type.startsWith('image/') ||
    file.type === 'image/svg+xml' ||
    file.type === 'image/gif' ||
    originalBytes <= SKIP_BELOW_BYTES
  ) {
    return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
  }

  try {
    const img = await loadImageFromFile(file);
    const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(img.width, img.height));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
    }

    // White matte ensures transparent PNGs convert cleanly to JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', JPEG_QUALITY)
    );

    if (!blob || blob.size >= originalBytes) {
      return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
    }

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const optimizedFile = new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now()
    });

    return {
      file: optimizedFile,
      originalBytes,
      compressedBytes: optimizedFile.size,
      wasCompressed: true
    };
  } catch {
    // Graceful fallback: never block a field inspection upload if browser decode fails
    return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
  }
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export function formatBytesCompact(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
