import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { compressImageDataUrl, compressImageFile } from '../utils/imageCompressor';

interface PhotoCaptureProps {
  photoDataUrl?: string;
  onChange: (dataUrl: string | undefined) => void;
  assetCode: string;
  itemTitle: string;
  optional?: boolean;
}

function createSimulatedPhotoSvg(assetCode: string, itemTitle: string): string {
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const safeTitle = itemTitle.slice(0, 44).replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750" viewBox="0 0 640 400">
    <rect width="640" height="400" fill="#0E2A47"/>
    <rect x="20" y="20" width="600" height="360" rx="16" fill="#133457" stroke="#92C020" stroke-width="3"/>
    <rect x="44" y="44" width="210" height="34" rx="8" fill="#E05252"/>
    <text x="149" y="67" fill="#ffffff" font-family="monospace" font-size="14" font-weight="bold" text-anchor="middle">SCHIVO · EVIDENCIA</text>
    <text x="596" y="67" fill="#C2D6E2" font-family="monospace" font-size="14" text-anchor="end">${stamp} HRS</text>
    <circle cx="320" cy="186" r="54" fill="#92C020" fill-opacity="0.18" stroke="#92C020" stroke-width="3"/>
    <path d="M294 186h52M320 160v52" stroke="#92C020" stroke-width="4" stroke-linecap="round"/>
    <text x="320" y="286" fill="#ffffff" font-family="sans-serif" font-size="22" font-weight="bold" text-anchor="middle">${assetCode} — EVIDENCIA CAPTURADA</text>
    <text x="320" y="318" fill="#C2D6E2" font-family="sans-serif" font-size="15" text-anchor="middle">${safeTitle}</text>
    <text x="320" y="348" fill="#94a3b8" font-family="monospace" font-size="12" text-anchor="middle">Schivo Manufacturing Mexico SA de CV · JPEG ≤800px</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const PhotoCapture: React.FC<PhotoCaptureProps> = ({
  photoDataUrl,
  onChange,
  assetCode,
  itemTitle,
  optional = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [metaInfo, setMetaInfo] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!photoDataUrl) {
      setMetaInfo(null);
      setErrorMsg(null);
    }
  }, [photoDataUrl]);

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsCompressing(true);
    setErrorMsg(null);
    try {
      const compressed = await compressImageFile(file, 800, 0.7);
      onChange(compressed.dataUrl);
      setMetaInfo(
        `${compressed.width}×${compressed.height}px · ${compressed.sizeKB} KB JPEG (antes ${compressed.originalSizeKB} KB)`
      );
    } catch {
      setErrorMsg('No se pudo comprimir la fotografía. Intenta con otra imagen.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleSimulatedCapture = async () => {
    setIsCompressing(true);
    setErrorMsg(null);
    try {
      const svgUrl = createSimulatedPhotoSvg(assetCode, itemTitle);
      const compressed = await compressImageDataUrl(svgUrl, 800, 0.7);
      onChange(compressed.dataUrl);
      setMetaInfo(`${compressed.width}×${compressed.height}px · ${compressed.sizeKB} KB JPEG`);
    } catch {
      onChange(createSimulatedPhotoSvg(assetCode, itemTitle));
      setMetaInfo('Evidencia demo lista');
    } finally {
      setIsCompressing(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-sm font-extrabold text-[#0E2A47] dark:text-slate-200">
          Fotografía de Evidencia{' '}
          {optional ? (
            <span className="text-slate-500 dark:text-slate-400 font-bold">(Opcional)</span>
          ) : (
            <span className="text-[#E05252]">* (Obligatoria)</span>
          )}
        </span>
        {photoDataUrl && (
          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#3f7c2a] dark:text-[#74B85B]">
            <CheckCircle2 className="w-4 h-4" />
            {metaInfo ? `Optimizada · ${metaInfo}` : 'Adjunta (<150 KB)'}
          </span>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />

      {isCompressing && (
        <div className="rounded-xl bg-[#C2D6E2]/50 dark:bg-slate-800 border border-[#2E75B6]/35 px-4 py-3 text-sm font-bold text-[#0E2A47] dark:text-cyan-200 flex items-center gap-2.5">
          <Loader2 className="w-5 h-5 animate-spin text-[#2E75B6]" />
          <span>Optimizando fotografía a máx. 800px JPEG (&lt;150 KB)...</span>
        </div>
      )}

      {errorMsg && (
        <p className="text-xs font-bold text-[#E05252] bg-[#E05252]/10 border border-[#E05252]/30 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      {photoDataUrl ? (
        <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950">
          <img
            src={photoDataUrl}
            alt="Evidencia fotográfica"
            className="w-full max-h-56 object-cover"
          />
          <div className="p-3 flex flex-wrap gap-2 justify-between items-center bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isCompressing}
              className="min-h-12 flex-1 px-4 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Camera className="w-5 h-5" />
              <span>Tomar Otra Foto</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onChange(undefined);
                setMetaInfo(null);
              }}
              className="min-h-12 px-4 rounded-xl bg-[#E05252]/15 hover:bg-[#E05252]/25 border border-[#E05252]/40 text-[#c93636] dark:text-red-300 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-5 h-5" />
              <span>Quitar</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isCompressing}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-14 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] disabled:opacity-60 text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
          >
            <Camera className="w-5 h-5" />
            <span>Tomar / Adjuntar Foto</span>
          </button>

          <button
            type="button"
            disabled={isCompressing}
            onClick={handleSimulatedCapture}
            className="min-h-14 px-4 rounded-xl bg-[#B0CAD8] hover:bg-[#9AB9CA] text-[#0E2A47] dark:bg-slate-800 dark:hover:bg-slate-700 dark:border dark:border-slate-700 dark:text-slate-200 disabled:opacity-60 font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <ImagePlus className="w-5 h-5" />
            <span>Captura Rápida (Demo)</span>
          </button>
        </div>
      )}
    </div>
  );
};
