import React, { useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, X } from 'lucide-react';
import type { Asset } from '../types';

interface QrLabelModalProps {
  asset: Asset | null;
  onClose: () => void;
}

export const QrLabelModal: React.FC<QrLabelModalProps> = ({ asset, onClose }) => {
  useEffect(() => {
    if (!asset) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [asset, onClose]);

  if (!asset) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header (Hidden on Print) */}
        <div className="px-5 py-4 bg-[#0E2A47] dark:bg-[#091A2C] text-white flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold">Etiqueta QR de Máquina</h2>
            <p className="text-xs text-[#C2D6E2]">
              Solo código QR y nombre de máquina · Lista para imprimir o PDF
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable Label Area — ONLY QR Code + Machine Name */}
        <div className="p-6 bg-[#ECEFF1] dark:bg-slate-950 flex justify-center">
          <div
            id="qr-label-print-area"
            className="w-full max-w-xs rounded-2xl bg-white text-black border border-slate-200 p-6 flex flex-col items-center justify-center text-center gap-4 shadow-sm"
          >
            <QRCodeSVG
              value={asset.code}
              size={220}
              level="H"
              includeMargin={false}
              bgColor="#ffffff"
              fgColor="#000000"
            />
            <p className="text-2xl font-black text-black leading-tight tracking-tight break-words w-full">
              {asset.name}
            </p>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-12 flex-1 px-4 rounded-xl bg-[#2E75B6] hover:bg-[#245f96] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Printer className="w-5 h-5" />
            <span>Imprimir / Guardar PDF</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-12 px-5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#0E2A47] dark:text-slate-200 font-bold text-sm cursor-pointer transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
