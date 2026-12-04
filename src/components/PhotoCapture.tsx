import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { compressImageFile } from '../utils/imageCompressor';

interface PhotoCaptureProps {
  photoDataUrl?: string;
  onChange: (dataUrl: string | undefined) => void;
  assetCode: string;
  itemTitle: string;
  optional?: boolean;
}

export const PhotoCapture: React.FC<PhotoCaptureProps> = ({
  photoDataUrl,
  onChange,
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
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'No se pudo procesar la fotografía. Usa únicamente imágenes reales JPG, PNG o WebP.'
      );
    } finally {
      setIsCompressing(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          Fotografía de Evidencia{' '}
          {optional ? (
            <span className="text-slate-400 font-normal">(Opcional · compresión automática)</span>
          ) : (
            <span className="text-rose-600 dark:text-rose-400">* (Obligatoria)</span>
          )}
        </span>
        {photoDataUrl && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {metaInfo ? `Optimizada · ${metaInfo}` : 'Adjunta (<150 KB)'}
          </span>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileChange}
        className="hidden"
      />

      {isCompressing && (
        <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#0E2A47] dark:text-sky-400" />
          <span>Optimizando fotografía a máx. 800px JPEG (&lt;150 KB)...</span>
        </div>
      )}

      {errorMsg && (
        <p className="text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      {photoDataUrl ? (
        <div className="rounded-xl overflow-hidden border border-slate-200/90 dark:border-slate-800 bg-slate-100 dark:bg-slate-950">
          <img
            src={photoDataUrl}
            alt="Evidencia fotográfica"
            className="w-full max-h-56 object-cover"
          />
          <div className="p-3 flex flex-wrap gap-2 justify-between items-center bg-white dark:bg-[#0F1928] border-t border-slate-200/80 dark:border-slate-800">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isCompressing}
              className="h-10 flex-1 px-4 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Camera className="w-4 h-4" />
              <span>Tomar / Cambiar Foto</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onChange(undefined);
                setMetaInfo(null);
              }}
              className="h-10 px-4 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-600 dark:hover:text-white border border-rose-200 dark:border-rose-500/30 font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>Quitar</span>
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={isCompressing}
          onClick={() => fileInputRef.current?.click()}
          className="w-full h-11 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Camera className="w-4 h-4" />
          <span>Tomar / Adjuntar Fotografía</span>
        </button>
      )}
    </div>
  );
};
