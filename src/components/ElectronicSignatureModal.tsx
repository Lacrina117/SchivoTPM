import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  FolderArchive,
  KeyRound,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export interface ElectronicSignatureModalProps {
  isOpen: boolean;
  periodLabel: string;
  periodKey: string;
  eligiblePhotosCount: number;
  eligibleRecordsCount: number;
  protectedOpenTicketsCount: number;
  protectedReferencePhotosCount: number;
  defaultArchiveSuggestion: string;
  isSubmitting?: boolean;
  externalError?: string | null;
  onCancel: () => void;
  onConfirm: (payload: { archiveReference: string; password: string }) => void | Promise<void>;
}

export const ElectronicSignatureModal: React.FC<ElectronicSignatureModalProps> = ({
  isOpen,
  periodLabel,
  periodKey,
  eligiblePhotosCount,
  eligibleRecordsCount,
  protectedOpenTicketsCount,
  protectedReferencePhotosCount,
  defaultArchiveSuggestion,
  isSubmitting = false,
  externalError = null,
  onCancel,
  onConfirm,
}) => {
  const { user } = useAuth();
  const [archiveReference, setArchiveReference] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setArchiveReference(defaultArchiveSuggestion);
      setPassword('');
      setShowPassword(false);
      setLocalError(null);
    }
  }, [isOpen, defaultArchiveSuggestion]);

  if (!isOpen) return null;

  const cleanRef = archiveReference.trim();
  const cleanPwd = password.trim();
  const isValid = cleanRef.length >= 8 && cleanPwd.length >= 4;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (cleanRef.length < 8) {
      setLocalError(
        'Especifica la ruta o nombre oficial donde Gerencia resguardó el archivo (mín. 8 caracteres).'
      );
      return;
    }
    if (cleanPwd.length < 4) {
      setLocalError('Ingresa tu contraseña personal para emitir la firma electrónica.');
      return;
    }
    await onConfirm({ archiveReference: cleanRef, password: cleanPwd });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="esig-modal-title"
    >
      <div className="w-full max-w-xl my-auto overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 bg-[#091626] px-5 py-4 text-white">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#92C020]/20 text-[#92C020]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#92C020]">
                Firma Electrónica · 21 CFR Part 11 · {periodKey}
              </p>
              <h3 id="esig-modal-title" className="mt-0.5 text-base font-extrabold text-white">
                Autorizar Liberación Controlada de Evidencias
              </h3>
              <p className="mt-0.5 text-xs text-slate-300">
                Periodo cerrado: <strong>{periodLabel}</strong> ({eligiblePhotosCount} foto(s) en{' '}
                {eligibleRecordsCount} registro(s) cerrado(s))
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            aria-label="Cerrar"
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-950 space-y-1.5 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-extrabold flex items-center gap-1.5 text-amber-900 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Alcance y Protecciones Normativas Garantizadas
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                Se eliminarán <strong>únicamente {eligiblePhotosCount} archivo(s) binario(s)</strong>{' '}
                de auditorías cerradas y tickets <strong>Resueltos</strong> de {periodLabel}.
              </li>
              <li>
                <strong>NUNCA se borran registros de texto</strong>, métricas, causas raíz ni firmas.
              </li>
              <li>
                <strong>{protectedReferencePhotosCount} imagen(es) de referencia TPM</strong> y{' '}
                <strong>{protectedOpenTicketsCount} ticket(s) abierto(s)/en proceso</strong> quedan
                estrictamente protegidos.
              </li>
            </ul>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="archive-reference-input"
              className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
            >
              <FolderArchive className="h-3.5 w-3.5 text-[#2E75B6]" />
              Ubicación / Nombre Oficial del Respaldo Guardado <span className="text-red-500">*</span>
            </label>
            <input
              id="archive-reference-input"
              type="text"
              required
              maxLength={300}
              value={archiveReference}
              onChange={(e) => setArchiveReference(e.target.value)}
              placeholder={`Ej. Servidor Planta / Respaldos / Schivo360_Archivo_${periodKey}.zip`}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#2E75B6] focus:outline-none focus:ring-2 focus:ring-[#2E75B6]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Esta referencia quedará grabada en cada registro archivado y en los PDFs futuros.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                Firmante: {user?.name ?? 'Admin Principal'} (#{user?.employeeNumber ?? '—'})
              </span>
              <span className="rounded-full bg-[#0E2A47] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#92C020]">
                Validación bcrypt
              </span>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="esig-password-input"
                className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
              >
                <Lock className="h-3.5 w-3.5 text-slate-500" />
                Re-ingresa tu Contraseña para Firmar <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <input
                  id="esig-password-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  maxLength={128}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setLocalError(null);
                  }}
                  placeholder="Contraseña personal del Admin Principal"
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2E75B6] focus:outline-none focus:ring-2 focus:ring-[#2E75B6]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Al firmar certifico que el archivo <code>Schivo360_Archivo_{periodKey}.zip</code>{' '}
                fue descargado, verificado y resguardado oficialmente antes de liberar el espacio.
              </p>
            </div>
          </div>

          {(localError || externalError) && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
              {localError || externalError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onCancel}
              disabled={isSubmitting}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isValid || isSubmitting}
              className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting
                ? 'Verificando firma y depurando...'
                : 'Firmar y Liberar Fotos Archivadas'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
