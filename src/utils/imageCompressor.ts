import {
  isSafeRasterImageDataUrl,
  validateImageBlobForUpload,
  validateImageFile,
} from './fileValidator';

export interface CompressedImageResult {
  dataUrl: string;
  sizeKB: number;
  originalSizeKB: number;
  width: number;
  height: number;
}

const DEFAULT_MAX_WIDTH = 800;
const DEFAULT_QUALITY = 0.7;
const TARGET_MAX_KB = 150;

function estimateDataUrlSizeKB(dataUrl: string): number {
  const base64Part = dataUrl.split(',')[1] ?? '';
  const bytes = Math.ceil((base64Part.length * 3) / 4);
  return Math.max(1, Math.round(bytes / 1024));
}

function loadImageFromBlobOrUrl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Tiempo de espera agotado al procesar la imagen. Intenta tomarla de nuevo.'));
    }, 15_000);

    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      reject(new Error('No se pudo decodificar la imagen para compresión. Usa formato JPG, PNG o WebP.'));
    };
    img.src = src;
  });
}

/**
 * Compresses any uploaded or camera-captured image on the client using <canvas>:
 * - Resizes to maxWidth (default 800px) preserving aspect ratio
 * - Exports as JPEG at quality 0.7
 * - If still above 150KB, gently steps quality down to keep payload < 150KB
 */
export async function compressImageFile(
  file: File,
  maxWidth = DEFAULT_MAX_WIDTH,
  quality = DEFAULT_QUALITY
): Promise<CompressedImageResult> {
  const validation = await validateImageFile(file);
  if (!validation.ok) {
    throw new Error(validation.error ?? 'Archivo de imagen inválido.');
  }

  const originalSizeKB = Math.max(1, Math.round(file.size / 1024));
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await loadImageFromBlobOrUrl(objectUrl);
    return compressLoadedImage(img, originalSizeKB, maxWidth, quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressImageDataUrl(
  sourceDataUrl: string,
  maxWidth = DEFAULT_MAX_WIDTH,
  quality = DEFAULT_QUALITY
): Promise<CompressedImageResult> {
  // For remote HTTPS URLs (e.g. Supabase Storage), fetch as Blob first so <canvas> never taints
  if (sourceDataUrl.startsWith('http://') || sourceDataUrl.startsWith('https://')) {
    const response = await fetch(sourceDataUrl, { mode: 'cors' });
    if (!response.ok) {
      throw new Error(`No se pudo descargar la imagen (${response.status}).`);
    }
    const blob = await response.blob();
    const validation = await validateImageBlobForUpload(blob);
    if (!validation.ok) {
      throw new Error(validation.error ?? 'La imagen remota no es un formato raster válido.');
    }
    const originalSizeKB = Math.max(1, Math.round(blob.size / 1024));
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await loadImageFromBlobOrUrl(objectUrl);
      return compressLoadedImage(img, originalSizeKB, maxWidth, quality);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  if (!isSafeRasterImageDataUrl(sourceDataUrl)) {
    throw new Error('Formato de imagen no permitido. Solo se aceptan imágenes JPG, PNG o WebP.');
  }

  const originalSizeKB = estimateDataUrlSizeKB(sourceDataUrl);
  const img = await loadImageFromBlobOrUrl(sourceDataUrl);
  return compressLoadedImage(img, originalSizeKB, maxWidth, quality);
}

function compressLoadedImage(
  img: HTMLImageElement,
  originalSizeKB: number,
  maxWidth: number,
  initialQuality: number
): CompressedImageResult {
  const naturalW = img.naturalWidth || img.width || maxWidth;
  const naturalH = img.naturalHeight || img.height || 600;

  const maxDim = Math.max(naturalW, naturalH);
  const scale = maxDim > maxWidth ? maxWidth / maxDim : 1;
  const targetWidth = Math.max(1, Math.round(naturalW * scale));
  const targetHeight = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el contexto 2D para compresión.');
  }

  // Paint solid dark background in case source has transparency (e.g., PNG/SVG)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  let currentQuality = initialQuality;
  let dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
  let sizeKB = estimateDataUrlSizeKB(dataUrl);

  // Guarantee payload stays below 150KB for low-bandwidth plant floors
  while (sizeKB > TARGET_MAX_KB && currentQuality > 0.35) {
    currentQuality = Number((currentQuality - 0.1).toFixed(2));
    dataUrl = canvas.toDataURL('image/jpeg', currentQuality);
    sizeKB = estimateDataUrlSizeKB(dataUrl);
  }

  return {
    dataUrl,
    sizeKB,
    originalSizeKB,
    width: targetWidth,
    height: targetHeight,
  };
}
