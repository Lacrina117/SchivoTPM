import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { safeLogger } from '../utils/safeLogger';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Ocurrió un error inesperado en la interfaz.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    safeLogger.error('[Schivo 360 ErrorBoundary]', error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ hasError: false, errorMessage: '' });
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#ECEFF1] dark:bg-slate-950 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border-2 border-[#E05252] shadow-xl overflow-hidden text-center">
            <div className="h-2 bg-[#E05252]" />
            <div className="p-6 sm:p-8 space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#E05252]/15 text-[#E05252] flex items-center justify-center">
                <AlertTriangle className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-black text-[#0E2A47] dark:text-white">
                  Recuperación de Pantalla — Schivo 360
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  Tus datos guardados en la base de datos y en almacenamiento local están seguros.
                  Presiona el botón para continuar.
                </p>
                {import.meta.env.DEV && this.state.errorMessage && (
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-[#ECEFF1] dark:bg-slate-950 rounded-lg px-3 py-2 break-words mt-2">
                    {this.state.errorMessage}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={this.handleReload}
                className="w-full min-h-13 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] text-white font-black text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Recargar Aplicación</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
