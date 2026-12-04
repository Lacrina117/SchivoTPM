import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Delete,
  Eye,
  EyeOff,
  HardHat,
  Keyboard,
  Moon,
  Sun,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  DEPARTMENTS,
  isOperationalDepartment,
  type Department,
} from '../types/database';

type LoginTab = 'maquinista' | 'supervisor';

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const { isAuthenticated, isSupervisor, loginMachinist, loginSupervisor } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const [selectedDepartment, setSelectedDepartment] = useState<Department>('Maquinado');
  const [activeTab, setActiveTab] = useState<LoginTab>('maquinista');
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showKeypad, setShowKeypad] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (isAuthenticated) {
    return <Navigate to={isSupervisor ? '/supervision' : '/scan'} replace />;
  }

  const switchTab = (tab: LoginTab) => {
    setActiveTab(tab);
    setErrorMsg(null);
    setPassword('');
    setShowPassword(false);
    if (tab === 'supervisor') {
      setShowKeypad(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const result =
        activeTab === 'maquinista'
          ? await loginMachinist(employeeNumber, password, selectedDepartment)
          : await loginSupervisor(employeeNumber, password, selectedDepartment);

      if (result.ok) {
        navigate(activeTab === 'supervisor' ? '/supervision' : '/scan', { replace: true });
      } else {
        setErrorMsg(result.error ?? 'No se pudo iniciar sesión.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const isComingSoonDept = !isOperationalDepartment(selectedDepartment);

  return (
    <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#080E1A] text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row transition-colors">
      {/* Left Architectural Brand Column (Desktop) */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[46%] bg-[#091626] bg-precision-grid text-white flex-col justify-between p-10 xl:p-14 relative border-r border-white/[0.06]">
        <div className="flex items-center gap-3">
          <img
            src="/icon-192.png"
            alt="Schivo 360"
            className="w-10 h-10 rounded-xl object-cover ring-1 ring-white/15"
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-bold tracking-tight text-white">Schivo 360</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#92C020]" />
            </div>
            <p className="text-xs text-slate-400">Schivo Manufacturing Mexico SA de CV</p>
          </div>
        </div>

        <div className="max-w-md space-y-6">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.14em] text-[#92C020]">
            <span className="w-5 h-px bg-[#92C020]" />
            <span>Sistema Operativo de Piso</span>
          </div>

          <h1 className="text-3xl xl:text-4xl font-bold tracking-[-0.03em] leading-[1.15] text-white">
            Precisión operativa en cada turno y cada estación.
          </h1>

          <p className="text-sm leading-relaxed text-slate-400">
            Gestión unificada de mantenimiento autónomo, auditorías en piso, tarjetas rojas y
            trazabilidad de incidencias con soporte offline-first.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-white/[0.08]">
            {[
              { code: '01', label: 'TPM & 5S', desc: 'Checklist guiado por QR' },
              { code: '02', label: 'Andon & Hallazgos', desc: 'Cierre Antes / Después' },
              { code: '03', label: 'Entrega de Turno', desc: 'Control Día y Noche' },
              { code: '04', label: 'Supervisión', desc: 'Métricas y reportes PDF' },
            ].map((mod) => (
              <div
                key={mod.code}
                className="rounded-lg bg-white/[0.03] border border-white/[0.07] p-3.5"
              >
                <span className="font-mono text-[11px] text-[#92C020]">{mod.code}</span>
                <p className="text-[13px] font-semibold text-white mt-1">{mod.label}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">{mod.desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span>Planta México · Control de Acceso</span>
          <span>Ing. Jesus Jimenez</span>
        </div>
      </aside>

      {/* Right Authentication Workspace */}
      <div className="flex-1 flex flex-col justify-between bg-white dark:bg-[#0B1220]">
        {/* Slim Top Controls */}
        <header className="px-5 sm:px-8 h-16 flex items-center justify-between lg:justify-end">
          <div className="flex lg:hidden items-center gap-2.5">
            <img
              src="/icon-192.png"
              alt="Schivo 360"
              className="w-8 h-8 rounded-lg object-cover ring-1 ring-slate-200 dark:ring-slate-700"
            />
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white leading-none">
                Schivo 360
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Schivo Manufacturing Mexico
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            title={isDark ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        {/* Centered Focused Form */}
        <main className="flex-1 flex items-center justify-center px-5 sm:px-8 py-6">
          <div className="w-full max-w-[420px] space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-2xl font-bold tracking-[-0.025em] text-slate-900 dark:text-white">
                Iniciar sesión
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Selecciona tu departamento y perfil para acceder al piso de planta.
              </p>
            </div>

            {/* Department Selector — Clean Compact Pills */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                Departamento
              </label>
              <div className="flex flex-wrap gap-1.5">
                {DEPARTMENTS.map((dept) => {
                  const isActive = selectedDepartment === dept;
                  const operational = isOperationalDepartment(dept);
                  return (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => {
                        setSelectedDepartment(dept);
                        setErrorMsg(null);
                      }}
                      className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#0E2A47] border-[#0E2A47] text-white dark:bg-[#2E75B6] dark:border-[#2E75B6] font-semibold'
                          : operational
                            ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800/80 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          operational
                            ? 'bg-[#92C020]'
                            : isActive
                              ? 'bg-white/50'
                              : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      />
                      <span>{dept}</span>
                    </button>
                  );
                })}
              </div>
              {isComingSoonDept && (
                <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg px-3 py-2">
                  Módulo en configuración. Admin Principal y líderes autorizados pueden acceder para
                  gestionar personal.
                </p>
              )}
            </div>

            {/* Unified Segmented Role Control */}
            <div className="p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => switchTab('maquinista')}
                className={`h-10 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  activeTab === 'maquinista'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <HardHat className="w-4 h-4 shrink-0" />
                <span>Operador</span>
              </button>

              <button
                type="button"
                onClick={() => switchTab('supervisor')}
                className={`h-10 px-3 rounded-lg text-xs sm:text-[13px] font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  activeTab === 'supervisor'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <UserCheck className="w-4 h-4 shrink-0" />
                <span>Supervisor / Líder</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Employee Number */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="emp-number-input"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300 block"
                  >
                    Número de empleado
                  </label>
                  {activeTab === 'maquinista' && (
                    <button
                      type="button"
                      onClick={() => setShowKeypad((prev) => !prev)}
                      className="text-xs font-medium text-[#0E2A47] dark:text-sky-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                      <span>{showKeypad ? 'Ocultar teclado' : 'Teclado táctil'}</span>
                    </button>
                  )}
                </div>
                <input
                  id="emp-number-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="username"
                  maxLength={32}
                  required
                  value={employeeNumber}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setEmployeeNumber(e.target.value);
                  }}
                  placeholder={activeTab === 'maquinista' ? 'Ej. 1001' : 'Ej. 9001'}
                  className="w-full h-11 px-3.5 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] focus:ring-3 focus:ring-[#0E2A47]/10 dark:focus:ring-[#2E75B6]/20 text-sm font-mono font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 outline-none transition-all"
                />

                {activeTab === 'maquinista' && showKeypad && (
                  <div className="grid grid-cols-3 gap-1.5 pt-1.5">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setEmployeeNumber((prev) => (prev.length < 10 ? prev + digit : prev));
                        }}
                        className="h-11 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.98] dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-base font-mono font-semibold text-slate-900 dark:text-white transition-all cursor-pointer"
                      >
                        {digit}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setEmployeeNumber('');
                      }}
                      className="h-11 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 transition-all cursor-pointer"
                    >
                      Limpiar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setEmployeeNumber((prev) => (prev.length < 10 ? prev + '0' : prev));
                      }}
                      className="h-11 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.98] dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-base font-mono font-semibold text-slate-900 dark:text-white transition-all cursor-pointer"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setEmployeeNumber((prev) => prev.slice(0, -1));
                      }}
                      aria-label="Borrar último dígito"
                      className="h-11 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-300 flex items-center justify-center transition-all cursor-pointer"
                    >
                      <Delete className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="user-password-input"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-300 block"
                >
                  Contraseña
                </label>
                <div className="relative">
                  <input
                    id="user-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    maxLength={128}
                    required
                    value={password}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setPassword(e.target.value);
                    }}
                    placeholder={
                      activeTab === 'maquinista'
                        ? 'Ingresa tu contraseña de operador'
                        : 'Ingresa tu contraseña de acceso'
                    }
                    className="w-full h-11 pl-3.5 pr-11 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 focus:border-[#0E2A47] dark:focus:border-[#2E75B6] focus:ring-3 focus:ring-[#0E2A47]/10 dark:focus:ring-[#2E75B6]/20 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex items-center justify-center cursor-pointer transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/80 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full h-11 rounded-lg bg-[#0E2A47] hover:bg-[#163B63] dark:bg-[#2E75B6] dark:hover:bg-[#24629B] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>
                  {isSubmitting
                    ? 'Verificando acceso...'
                    : activeTab === 'maquinista'
                      ? `Ingresar a ${selectedDepartment}`
                      : `Acceder como Líder · ${selectedDepartment}`}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </main>

        <footer className="py-4 px-5 text-center text-[11px] text-slate-400 dark:text-slate-600 lg:hidden">
          Schivo 360 · Schivo Manufacturing Mexico SA de CV · Ing. Jesus Jimenez
        </footer>
        <div className="hidden lg:block h-8" />
      </div>
    </div>
  );
};
