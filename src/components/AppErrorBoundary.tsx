import React from 'react';
import { AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react';
import { safeLogger } from '../utils/safeLogger';

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Global React Error Boundary for shop-floor tablets, supervisor workstations, and TV Live Boards.
 * Prevents White Screen of Death (WSOD) and offers safe recovery WITHOUT deleting IndexedDB
 * offline audits, tickets, or audit logs.
 */
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'Error inesperado en la interfaz de Schivo 360.';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    safeLogger.error('[Schivo 360 ErrorBoundary]', error, info.componentStack);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleResetUiAndReload = (): void => {
    try {
      // Clear only ephemeral UI caches/draft keys — NEVER touch IndexedDB (Schivo360OfflineDB)
      sessionStorage.clear();
    } catch {
      // Ignore storage access errors
    }
    window.location.assign('/');
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-[#0F1928] p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <p className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#92C020]">
                SCHIVO 360 · RECUPERACIÓN SEGURA
              </p>
              <h1 className="text-lg sm:text-xl font-extrabold text-white mt-0.5">
                Se detectó una interrupción inesperada en pantalla
              </h1>
            </div>
          </div>

          <p className="text-sm text-slate-300 leading-relaxed">
            Tus auditorías TPM, Tarjetas Rojas y registros guardados localmente en este dispositivo
            permanecen <strong className="text-emerald-400">100% protegidos</strong> en la base
            offline. Recarga la aplicación para continuar operando normalmente.
          </p>

          {import.meta.env.DEV && this.state.errorMessage && (
            <div className="rounded-xl border border-slate-700 bg-slate-900/70 px-3.5 py-2.5 text-xs font-mono text-slate-300 break-words">
              Detalle técnico: {this.state.errorMessage}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-[#92C020] hover:bg-[#82AD1B] text-[#091626] font-extrabold text-sm transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Recargar Aplicación</span>
            </button>
            <button
              type="button"
              onClick={this.handleResetUiAndReload}
              className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl border border-slate-600 bg-slate-800/80 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
            >
              <span>Volver al Inicio</span>
            </button>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-slate-800 text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Protección ISO 13485 activa · Sin pérdida de registros locales.</span>
          </div>
        </div>
      </div>
    );
  }
}
