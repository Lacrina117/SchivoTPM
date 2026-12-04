import React, { useEffect, useState } from 'react';
import { AlertTriangle, FileCheck2, ShieldAlert, X } from 'lucide-react';
import { auditReasonSchema } from '../utils/validationSchemas';

export interface ChangeReasonModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  badge?: string;
  confirmLabel?: string;
  variant?: 'primary' | 'danger';
  suggestedReasons?: string[];
  isSubmitting?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}

const MIN_REASON_LEN = 5;

export const ChangeReasonModal: React.FC<ChangeReasonModalProps> = ({
  isOpen,
  title,
  subtitle,
  badge,
  confirmLabel = 'Confirmar y Registrar',
  variant = 'primary',
  suggestedReasons = [],
  isSubmitting = false,
  onCancel,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setTouched(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const parsed = auditReasonSchema.safeParse(reason);
  const trimmed = reason.trim();
  const isValid = parsed.success;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!parsed.success || isSubmitting) return;
    await onConfirm(parsed.data);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-reason-modal-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div
          className={`flex items-start justify-between gap-3 border-b px-5 py-4 ${
            variant === 'danger'
              ? 'border-red-200 bg-red-50/80 dark:border-red-900/60 dark:bg-red-950/40'
              : 'border-slate-200 bg-[#0E2A47] text-white dark:border-slate-800 dark:bg-[#091626]'
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                variant === 'danger'
                  ? 'bg-red-100 text-red-600 dark:bg-red-900/60 dark:text-red-300'
                  : 'bg-[#2E75B6]/30 text-[#92C020]'
              }`}
            >
              {variant === 'danger' ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <FileCheck2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3
                id="change-reason-modal-title"
                className={`text-base font-extrabold ${
                  variant === 'danger'
                    ? 'text-red-900 dark:text-red-100'
                    : 'text-white'
                }`}
              >
                {title}
              </h3>
              {subtitle && (
                <p
                  className={`mt-0.5 text-xs ${
                    variant === 'danger'
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-slate-300'
                  }`}
                >
                  {subtitle}
                </p>
              )}
              {badge && (
                <span
                  className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${
                    variant === 'danger'
                      ? 'bg-red-200/80 text-red-900 dark:bg-red-900/70 dark:text-red-200'
                      : 'bg-white/15 text-[#92C020]'
                  }`}
                >
                  {badge}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className={`rounded-lg p-1.5 transition-colors ${
              variant === 'danger'
                ? 'text-red-700 hover:bg-red-200/60 dark:text-red-300 dark:hover:bg-red-900/50'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#2E75B6]" />
            <p>
              <strong>Control Normativo ISO 9001 / ISO 13485:</strong> Esta acción quedará registrada
              de forma inmutable en la <strong>Bitácora de Auditoría</strong> junto con tu usuario,
              fecha/hora del servidor, valor anterior y valor nuevo.
            </p>
          </div>

          {suggestedReasons.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Motivos frecuentes
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestedReasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setReason(s)}
                    className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:border-[#2E75B6] hover:bg-blue-50 hover:text-[#0E2A47] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-[#2E75B6] dark:hover:bg-slate-700"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="change-reason-textarea"
              className="mb-1.5 block text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200"
            >
              Motivo del cambio <span className="text-red-500">*</span>
            </label>
            <textarea
              id="change-reason-textarea"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder="Ej. Actualización de punto de inspección por hallazgo de auditoría interna / Ajuste de rol por cambio de puesto..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2E75B6] focus:outline-none focus:ring-2 focus:ring-[#2E75B6]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              autoFocus
            />
            <div className="mt-1 flex items-center justify-between text-[11px]">
              {touched && !isValid ? (
                <span className="font-semibold text-red-600 dark:text-red-400">
                  Ingresa al menos {MIN_REASON_LEN} caracteres explicando el motivo del cambio.
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  Mínimo {MIN_REASON_LEN} caracteres obligatorios.
                </span>
              )}
              <span
                className={`font-mono font-bold ${
                  isValid ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
              >
                {trimmed.length}/{MIN_REASON_LEN}+
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onCancel}
              disabled={isSubmitting}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isValid || isSubmitting}
              className={`rounded-xl px-4 py-2 text-xs font-extrabold text-white shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                variant === 'danger'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-[#0E2A47] hover:bg-[#163a61] dark:bg-[#2E75B6] dark:hover:bg-[#3b84c7]'
              }`}
            >
              {isSubmitting ? 'Guardando...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
