/**
 * Zero Trust Image Upload Validator (OWASP A03 / CWE-434).
 * Strictly enforces:
 *   1. Extension allowlist (.jpg, .jpeg, .png, .webp) & explicit blocklist (.svg, .html, .js, etc.)
 *   2. MIME type allowlist (image/jpeg, image/png, image/webp)
 *   3. Binary Magic Bytes inspection (JPEG FF D8 FF, PNG 89 50 4E 47 0D 0A 1A 0A, WebP RIFF....WEBP)
 *   4. Maximum file size bounds
 */

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const BLOCKED_EXTENSIONS = new Set([
  'svg',
  'svgz',
  'html',
  'htm',
  'xhtml',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'xml',
  'php',
  'exe',
  'sh',
  'bat',
  'cmd',
  'ps1',
]);

export const MAX_RAW_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB raw camera photo before compression
export const MAX_UPLOAD_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB max uploaded blob to Supabase Storage

export interface ValidatedImageResult {
  ok: boolean;
  detectedMime?: AllowedImageMimeType;
  ext?: 'jpg' | 'png' | 'webp';
  error?: string;
}

/**
 * Inspects the binary header (first 12 bytes) to identify real raster image signatures.
 */
export function detectImageMagicBytes(bytes: Uint8Array): AllowedImageMimeType | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" (52 49 46 46) at 0..3 and "WEBP" (57 45 42 50) at 8..11
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function mimeToSafeExtension(mime: AllowedImageMimeType): 'jpg' | 'png' | 'webp' {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot === -1 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot + 1);
}

/**
 * Validates a user-selected File before image decoding/compression.
 */
export async function validateImageFile(
  file: File,
  maxBytes = MAX_RAW_IMAGE_BYTES
): Promise<ValidatedImageResult> {
  if (!file || file.size <= 0) {
    return { ok: false, error: 'El archivo seleccionado está vacío.' };
  }

  if (file.size > maxBytes) {
    return {
      ok: false,
      error: `La imagen excede el tamaño máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`,
    };
  }

  // Check filename extension (reject double-extension tricks like evil.svg.jpg or blocked extensions)
  const lowerName = (file.name || '').trim().toLowerCase();
  const ext = getFileExtension(lowerName);
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: 'Formato de archivo bloqueado por seguridad (.svg, .html y scripts están prohibidos). Usa JPG, PNG o WebP.',
    };
  }
  if (/\.(svg|svgz|html|htm|js|mjs|xml|xhtml|php)\./i.test(lowerName)) {
    return {
      ok: false,
      error: 'Nombre de archivo inválido detectado por seguridad.',
    };
  }
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: 'Solo se permiten imágenes reales en formato JPG, PNG o WebP.',
    };
  }

  // Check declared MIME type
  const declaredMime = (file.type || '').trim().toLowerCase();
  if (
    declaredMime &&
    !(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(declaredMime)
  ) {
    return {
      ok: false,
      error: 'Tipo MIME no permitido. Solo se aceptan imágenes JPG, PNG o WebP.',
    };
  }

  // Inspect actual binary signature (magic bytes)
  const headerSlice = file.slice(0, 16);
  const buffer = await headerSlice.arrayBuffer();
  const headerBytes = new Uint8Array(buffer);
  const detectedMime = detectImageMagicBytes(headerBytes);

  if (!detectedMime) {
    return {
      ok: false,
      error:
        'La firma binaria del archivo no corresponde a una imagen válida (JPG, PNG o WebP). Archivo rechazado.',
    };
  }

  return {
    ok: true,
    detectedMime,
    ext: mimeToSafeExtension(detectedMime),
  };
}

/**
 * Validates an arbitrary Blob (e.g. from canvas or data URL) before uploading to Supabase Storage.
 */
export async function validateImageBlobForUpload(blob: Blob): Promise<ValidatedImageResult> {
  if (!blob || blob.size <= 0) {
    return { ok: false, error: 'Imagen vacía o corrupta.' };
  }
  if (blob.size > MAX_UPLOAD_IMAGE_BYTES) {
    return { ok: false, error: 'La imagen comprimida excede el límite de 2 MB para Storage.' };
  }

  const declaredMime = (blob.type || '').trim().toLowerCase();
  if (
    declaredMime &&
    !(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(declaredMime)
  ) {
    return { ok: false, error: 'Tipo MIME bloqueado antes de subir a Storage.' };
  }

  const buffer = await blob.slice(0, 16).arrayBuffer();
  const detectedMime = detectImageMagicBytes(new Uint8Array(buffer));
  if (!detectedMime) {
    return {
      ok: false,
      error: 'Firma binaria (magic bytes) inválida. Solo se permiten JPG, PNG o WebP reales.',
    };
  }

  return {
    ok: true,
    detectedMime,
    ext: mimeToSafeExtension(detectedMime),
  };
}

/**
 * Verifies a data: URL strictly encodes a permitted raster image MIME (never SVG/HTML/JS).
 */
export function isSafeRasterImageDataUrl(dataUrl: string): boolean {
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(dataUrl.trim());
}
