import React, { useEffect } from 'react';
import { Eye, Info, X } from 'lucide-react';

interface ReferenceImageModalProps {
  isOpen: boolean;
  onClose: () => void;
  imageUrl?: string;
  title: string;
  instruction?: string;
  orderNumber?: number;
  categoryTag?: string;
}

export const ReferenceImageModal: React.FC<ReferenceImageModalProps> = ({
  isOpen,
  onClose,
  imageUrl,
  title,
  instruction,
  orderNumber,
  categoryTag,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !imageUrl) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Referencia visual: ${title}`}
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[94vh] rounded-2xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-700/90 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Corporate Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#091626] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#92C020]/20 border border-[#92C020]/40 text-[#92C020] font-mono text-[11px] font-bold uppercase tracking-wider">
                <Eye className="w-3.5 h-3.5" />
                Guía Visual de Referencia
              </span>
              {categoryTag && (
                <span className="px-2 py-0.5 rounded-md bg-white/10 text-slate-200 text-[11px] font-semibold">
                  {categoryTag}
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-white mt-1 line-clamp-2">
              {orderNumber !== undefined && (
                <span className="font-mono text-[#92C020] mr-1.5">{orderNumber}.</span>
              )}
              {title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar imagen de referencia"
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Full-Size High-Clarity Image Container */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-slate-950/95 flex items-center justify-center p-3 sm:p-5">
          <img
            src={imageUrl}
            alt={`Referencia visual para ${title}`}
            className="max-w-full max-h-[54vh] sm:max-h-[60vh] w-auto h-auto rounded-xl object-contain shadow-lg ring-1 ring-white/10"
          />
        </div>

        {/* Instruction & Large Glove-Friendly Close Footer */}
        <div className="px-4 sm:px-6 py-4 bg-white dark:bg-[#0F1928] border-t border-slate-200/90 dark:border-slate-800 space-y-4 shrink-0">
          {instruction && instruction.trim().length > 0 && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 p-3.5 sm:p-4 flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#0E2A47]/10 dark:bg-[#2E75B6]/20 text-[#0E2A47] dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
                <Info className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Qué / dónde revisar
                </p>
                <p className="text-sm sm:text-[15px] text-slate-800 dark:text-slate-200 leading-relaxed mt-0.5">
                  {instruction}
                </p>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-14 rounded-xl bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] active:scale-[0.99] text-white font-bold text-base flex items-center justify-center gap-2 cursor-pointer transition-all shadow-sm"
          >
            <X className="w-5 h-5" />
            <span>Cerrar y Continuar Checklist</span>
          </button>
        </div>
      </div>
    </div>
  );
};
