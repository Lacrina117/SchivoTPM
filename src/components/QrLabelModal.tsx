import React, { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, X } from 'lucide-react';
import type { Asset, PlantArea } from '../types';

interface QrLabelModalProps {
  asset: Asset | null;
  batchAssets?: Asset[] | null;
  onClose: () => void;
}

export const QrLabelModal: React.FC<QrLabelModalProps> = ({
  asset,
  batchAssets = null,
  onClose,
}) => {
  const isBatchMode = Boolean(batchAssets && batchAssets.length > 0);
  const isOpen = Boolean(asset || isBatchMode);
  const [selectedArea, setSelectedArea] = useState<'Todas' | PlantArea>('Todas');

  useEffect(() => {
    if (isOpen) {
      setSelectedArea('Todas');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const availableAreas = useMemo(() => {
    if (!batchAssets) return [];
    return Array.from(new Set(batchAssets.map((a) => a.area)));
  }, [batchAssets]);

  const visibleBatchAssets = useMemo(() => {
    if (!batchAssets) return [];
    if (selectedArea === 'Todas') return batchAssets;
    return batchAssets.filter((a) => a.area === selectedArea);
  }, [batchAssets, selectedArea]);

  if (!isOpen) return null;

  return (
    <div
      className="qr-modal-backdrop fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={`qr-modal-shell ${
          isBatchMode ? 'max-w-3xl' : 'max-w-md'
        } w-full max-h-[90vh] rounded-xl bg-white dark:bg-[#0F1928] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-2xl flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header (Hidden on Print) */}
        <div className="qr-print-hide px-5 py-4 bg-[#091626] text-white flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-sm sm:text-base font-bold tracking-tight">
              {isBatchMode
                ? `Imprimir Etiquetas QR por Lote (${visibleBatchAssets.length})`
                : 'Etiqueta QR de Máquina'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {isBatchMode
                ? 'Hoja lista para imprimir o guardar en PDF con las máquinas seleccionadas'
                : 'Código QR y nombre de máquina · Lista para imprimir o PDF'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Batch Area Filter Bar */}
        {isBatchMode && availableAreas.length > 1 && (
          <div className="qr-print-hide px-5 py-3 bg-white dark:bg-[#0F1928] border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-1.5 shrink-0">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
              Área:
            </span>
            {(['Todas', ...availableAreas] as ('Todas' | PlantArea)[]).map((area) => (
              <button
                key={area}
                type="button"
                onClick={() => setSelectedArea(area)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  selectedArea === area
                    ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {area}
              </button>
            ))}
          </div>
        )}

        {/* Printable Label Area */}
        <div className="qr-modal-scroll p-5 sm:p-6 bg-slate-50 dark:bg-slate-950/70 overflow-y-auto flex-1 flex justify-center">
          {isBatchMode ? (
            <div
              id="qr-label-print-area"
              data-batch="true"
              className="w-full grid grid-cols-1 sm:grid-cols-2 gap-4"
            >
              {visibleBatchAssets.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl bg-white text-black border border-slate-200 p-5 flex flex-col items-center justify-center text-center gap-3 shadow-xs"
                >
                  <QRCodeSVG
                    value={item.code}
                    size={164}
                    level="H"
                    includeMargin={false}
                    bgColor="#ffffff"
                    fgColor="#000000"
                  />
                  <div className="w-full space-y-0.5">
                    <p className="text-lg font-bold text-black leading-tight tracking-tight break-words">
                      {item.name}
                    </p>
                    <p className="font-mono text-xs text-slate-600">
                      {item.code} · {item.area}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : asset ? (
            <div
              id="qr-label-print-area"
              className="w-full max-w-xs rounded-xl bg-white text-black border border-slate-200 p-6 flex flex-col items-center justify-center text-center gap-4 shadow-xs self-center"
            >
              <QRCodeSVG
                value={asset.code}
                size={220}
                level="H"
                includeMargin={false}
                bgColor="#ffffff"
                fgColor="#000000"
              />
              <div className="w-full space-y-0.5">
                <p className="text-2xl font-bold text-black leading-tight tracking-tight break-words">
                  {asset.name}
                </p>
                <p className="font-mono text-xs text-slate-500">{asset.code}</p>
              </div>
            </div>
          ) : null}
        </div>

        {/* Modal Footer Actions */}
        <div className="qr-print-hide p-4 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0F1928] flex flex-col sm:flex-row gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isBatchMode && visibleBatchAssets.length === 0}
            onClick={() => window.print()}
            className="h-10 flex-1 px-4 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-40 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>
              {isBatchMode
                ? `Imprimir ${visibleBatchAssets.length} Etiqueta(s) / PDF`
                : 'Imprimir / Guardar PDF'}
            </span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-lg bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm cursor-pointer transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
