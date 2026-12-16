export type ImageCategory =
  | 'rooms'
  | 'facilities'
  | 'common-areas'
  | 'logos'
  | 'institutional'
  | 'guests'
  | 'employees'
  | 'documents'
  | 'avatars';

export interface ProcessedImageResult {
  file: File;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: string;
}

const MIN_TARGET_BYTES = 50 * 1024;
const MAX_TARGET_BYTES = 150 * 1024;

export const IMAGE_CATEGORY_MAX_WIDTH: Record<ImageCategory, number | null> = {
  rooms: 1200,
  facilities: 1200,
  'common-areas': 1200,
  institutional: 1200,
  guests: 400,
  employees: 400,
  avatars: 400,
  documents: 1400,
  logos: null, // Preserve original dimensions and alpha transparency
};

let cachedWebpSupport: boolean | null = null;

function supportsWebpEncoding(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    cachedWebpSupport = canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

async function decodeImageWithOrientation(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement if createImageBitmap with options fails
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível ler a imagem selecionada.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Falha ao comprimir imagem no navegador.'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

function drawResizedCanvas(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number,
  preserveAlpha: boolean,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetWidth));
  canvas.height = Math.max(1, Math.round(targetHeight));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D indisponível para processar a imagem.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (!preserveAlpha) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  } else {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(source, 0, 0, srcWidth, srcHeight, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function renameWithExtension(originalName: string, mimeType: string): string {
  const base = originalName.replace(/\.[^.]+$/, '') || 'imagem';
  const ext =
    mimeType === 'image/webp'
      ? 'webp'
      : mimeType === 'image/png'
        ? 'png'
        : mimeType === 'image/gif'
          ? 'gif'
          : 'jpg';
  return `${base}.${ext}`;
}

/**
 * Processes and adaptively compresses an image using HTML5 Canvas before upload:
 * - Preserves aspect ratio and EXIF orientation
 * - Prefers WebP (preserving transparency for logos)
 * - Enforces category max width (1200px rooms/facilities, 400px guests/employees, original for logos)
 * - Targets 50 KB - 150 KB when applicable while preserving high visual clarity
 */
export async function processImageForUpload(
  file: File,
  category: ImageCategory,
): Promise<ProcessedImageResult> {
  const allowedInput = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
  if (!allowedInput.includes(file.type.toLowerCase())) {
    throw new Error('Formato de imagem inválido. Utilize PNG, JPG, WEBP ou GIF.');
  }

  // Animated GIFs cannot be re-encoded through a single-frame canvas without losing animation;
  // only pass through small GIFs directly.
  if (file.type.toLowerCase() === 'image/gif' && file.size <= MAX_TARGET_BYTES) {
    const decoded = await decodeImageWithOrientation(file);
    decoded.cleanup();
    return {
      file,
      width: decoded.width,
      height: decoded.height,
      sizeBytes: file.size,
      mimeType: file.type,
    };
  }

  const decoded = await decodeImageWithOrientation(file);
  try {
    const maxWidth = IMAGE_CATEGORY_MAX_WIDTH[category];
    const isLogo = category === 'logos';
    const preserveAlpha = isLogo || file.type.toLowerCase() === 'image/png' || file.type.toLowerCase() === 'image/webp';
    const preferWebp = supportsWebpEncoding();
    const targetMime = preferWebp ? 'image/webp' : preserveAlpha ? 'image/png' : 'image/jpeg';

    // If logo is already compact and uses a web-ready transparent format, preserve verbatim
    if (isLogo && file.size <= MAX_TARGET_BYTES && (file.type === 'image/webp' || file.type === 'image/png')) {
      return {
        file,
        width: decoded.width,
        height: decoded.height,
        sizeBytes: file.size,
        mimeType: file.type,
      };
    }

    let targetWidth = decoded.width;
    let targetHeight = decoded.height;
    if (maxWidth !== null && decoded.width > maxWidth) {
      const ratio = maxWidth / decoded.width;
      targetWidth = maxWidth;
      targetHeight = Math.max(1, Math.round(decoded.height * ratio));
    }

    // If already within max width, already WebP, and already within/below target size, keep as-is
    if (
      !isLogo &&
      targetWidth === decoded.width &&
      file.type.toLowerCase() === 'image/webp' &&
      file.size <= MAX_TARGET_BYTES
    ) {
      return {
        file,
        width: decoded.width,
        height: decoded.height,
        sizeBytes: file.size,
        mimeType: file.type,
      };
    }

    let canvas = drawResizedCanvas(
      decoded.source,
      decoded.width,
      decoded.height,
      targetWidth,
      targetHeight,
      preserveAlpha,
    );

    // Logos: preserve dimensions & transparency with high quality WebP/PNG
    if (isLogo) {
      let bestBlob = await canvasToBlob(canvas, targetMime, targetMime === 'image/webp' ? 0.92 : undefined);
      if (targetMime === 'image/webp' && bestBlob.size > MAX_TARGET_BYTES) {
        for (const q of [0.85, 0.78, 0.7]) {
          const candidate = await canvasToBlob(canvas, 'image/webp', q);
          bestBlob = candidate;
          if (candidate.size <= MAX_TARGET_BYTES) break;
        }
      }
      const processedFile = new File([bestBlob], renameWithExtension(file.name, bestBlob.type || targetMime), {
        type: bestBlob.type || targetMime,
      });
      return {
        file: processedFile,
        width: canvas.width,
        height: canvas.height,
        sizeBytes: processedFile.size,
        mimeType: processedFile.type,
      };
    }

    // Adaptive compression targeting 50 KB - 150 KB
    let quality = 0.86;
    let bestBlob = await canvasToBlob(canvas, targetMime, quality);

    if (bestBlob.size < MIN_TARGET_BYTES && file.size > MIN_TARGET_BYTES) {
      // Boost quality slightly to maximize clarity while staying under 150 KB
      const highBlob = await canvasToBlob(canvas, targetMime, 0.94);
      if (highBlob.size <= MAX_TARGET_BYTES) {
        bestBlob = highBlob;
      }
    } else if (bestBlob.size > MAX_TARGET_BYTES) {
      // Binary search quality between 0.48 and 0.85
      let low = 0.48;
      let high = 0.85;
      let chosen: Blob | null = null;
      for (let i = 0; i < 5; i++) {
        const mid = Number(((low + high) / 2).toFixed(2));
        const candidate = await canvasToBlob(canvas, targetMime, mid);
        if (candidate.size <= MAX_TARGET_BYTES) {
          chosen = candidate;
          low = mid + 0.01;
          if (candidate.size >= MIN_TARGET_BYTES) {
            break;
          }
        } else {
          high = mid - 0.01;
        }
        bestBlob = candidate;
      }
      if (chosen) {
        bestBlob = chosen;
      }

      // If still larger than 150 KB at minimum acceptable quality, gently scale down dimensions once
      if (bestBlob.size > MAX_TARGET_BYTES && canvas.width > 320) {
        const scale = Math.max(0.7, Math.sqrt(MAX_TARGET_BYTES / bestBlob.size));
        canvas = drawResizedCanvas(
          decoded.source,
          decoded.width,
          decoded.height,
          Math.max(320, Math.round(canvas.width * scale)),
          Math.max(1, Math.round(canvas.height * scale)),
          preserveAlpha,
        );
        bestBlob = await canvasToBlob(canvas, targetMime, 0.78);
        if (bestBlob.size > MAX_TARGET_BYTES) {
          bestBlob = await canvasToBlob(canvas, targetMime, 0.65);
        }
      }
    }

    const finalMime = bestBlob.type || targetMime;
    const processedFile = new File([bestBlob], renameWithExtension(file.name, finalMime), {
      type: finalMime,
    });

    return {
      file: processedFile,
      width: canvas.width,
      height: canvas.height,
      sizeBytes: processedFile.size,
      mimeType: processedFile.type,
    };
  } finally {
    decoded.cleanup();
  }
}
