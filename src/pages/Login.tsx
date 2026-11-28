import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  Delete,
  Eye,
  EyeOff,
  HardHat,
  KeyRound,
  Keyboard,
  Moon,
  ShieldCheck,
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
    <div className="min-h-screen bg-[#ECEFF1] dark:bg-slate-950 text-[#0E2A47] dark:text-slate-100 flex flex-col justify-between transition-colors">
      {/* Top Corporate Bar */}
      <header className="bg-[#0E2A47] dark:bg-[#091A2C] text-white border-b border-white/10 dark:border-slate-800 px-4 sm:px-6 py-3.5">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#92C020] text-[#0E2A47] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 stroke-[2.5]" />
            </div>
            <div>
              <p className="text-sm sm:text-base font-extrabold leading-tight">
                Schivo Manufacturing Mexico SA de CV
              </p>
              <p className="text-[11px] text-[#C2D6E2]">
                Plataforma Industrial Multidepartamental · TPM · 5S · LPA · Andon
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            title={
              isDark ? 'Cambiar a Modo Claro Corporativo' : 'Cambiar a Modo Oscuro Turno Nocturno'
            }
            className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            {isDark ? (
              <Sun className="w-5 h-5 text-[#F59E0B]" />
            ) : (
              <Moon className="w-5 h-5 text-[#C2D6E2]" />
            )}
          </button>
        </div>
      </header>

      {/* Centered Login Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg overflow-hidden">
          <div className="h-2 bg-[#92C020]" />

          {/* Corporate Identity Header */}
          <div className="px-6 pt-5 pb-4 bg-[#C2D6E2]/55 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-center space-y-1">
            <div className="w-13 h-13 mx-auto rounded-2xl bg-[#0E2A47] text-white flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-7 h-7 text-[#92C020]" />
            </div>
            <h1 className="text-lg sm:text-xl font-black text-[#0E2A47] dark:text-white tracking-tight pt-1">
              Schivo Manufacturing Mexico SA de CV
            </h1>
            <p className="text-xs font-bold text-[#0E2A47]/75 dark:text-slate-300">
              Control de Acceso por Departamento · Autenticación Segura
            </p>
          </div>

          <div className="p-5 sm:p-6 space-y-4">
            {/* Department Selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-extrabold text-[#0E2A47] dark:text-slate-200 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-[#2E75B6]" />
                <span>Departamento</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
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
                      className={`min-h-11 px-2.5 py-1.5 rounded-xl border-2 text-xs font-extrabold flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                        isActive
                          ? 'bg-[#0E2A47] border-[#0E2A47] text-white shadow-xs dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                          : 'bg-[#ECEFF1] border-slate-200 text-[#0E2A47] hover:bg-[#C2D6E2]/70 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="truncate max-w-full">{dept}</span>
                      <span
                        className={`text-[9px] font-black uppercase px-1.5 py-0.2 rounded ${
                          operational
                            ? isActive
                              ? 'bg-[#92C020] text-[#0E2A47]'
                              : 'bg-[#74B85B]/20 text-[#2b6318] dark:text-[#98db7f]'
                            : isActive
                              ? 'bg-white/20 text-[#C2D6E2]'
                              : 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {operational ? 'Activo' : 'Próximamente'}
                      </span>
                    </button>
                  );
                })}
              </div>
              {isComingSoonDept && (
                <p className="text-[11px] font-semibold text-[#2E75B6] dark:text-cyan-400">
                  Módulo operativo en configuración. Admin Principal y líderes autorizados pueden ingresar para configurar personal.
                </p>
              )}
            </div>

            {/* Two Giant Tactile Role Tabs */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => switchTab('maquinista')}
                className={`min-h-13 px-3 rounded-xl border-2 font-extrabold text-xs sm:text-sm flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  activeTab === 'maquinista'
                    ? 'bg-[#0E2A47] border-[#0E2A47] text-white shadow-sm dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                    : 'bg-[#B0CAD8]/55 border-slate-200 text-[#0E2A47] hover:bg-[#B0CAD8] dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <HardHat className="w-5 h-5" />
                <span>Operador / Maquinista</span>
              </button>

              <button
                type="button"
                onClick={() => switchTab('supervisor')}
                className={`min-h-13 px-3 rounded-xl border-2 font-extrabold text-xs sm:text-sm flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  activeTab === 'supervisor'
                    ? 'bg-[#0E2A47] border-[#0E2A47] text-white shadow-sm dark:bg-[#2E75B6] dark:border-[#2E75B6]'
                    : 'bg-[#B0CAD8]/55 border-slate-200 text-[#0E2A47] hover:bg-[#B0CAD8] dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <UserCheck className="w-5 h-5" />
                <span>Supervisor / Líder</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Employee Number */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="emp-number-input"
                    className="text-xs sm:text-sm font-extrabold text-[#0E2A47] dark:text-slate-200 block"
                  >
                    Número de Empleado *
                  </label>
                  {activeTab === 'maquinista' && (
                    <button
                      type="button"
                      onClick={() => setShowKeypad((prev) => !prev)}
                      className="text-[11px] font-extrabold text-[#2E75B6] dark:text-cyan-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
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
                  required
                  value={employeeNumber}
                  onChange={(e) => {
                    setErrorMsg(null);
                    setEmployeeNumber(e.target.value);
                  }}
                  placeholder={
                    activeTab === 'maquinista'
                      ? 'Ej. 1001, 1002, 1003'
                      : 'Ej. 9001, 9002 o 0001 (Admin)'
                  }
                  className="w-full min-h-13 px-4 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-base sm:text-lg font-mono font-extrabold text-[#0E2A47] dark:text-white placeholder:text-slate-400 outline-none"
                />

                {activeTab === 'maquinista' && showKeypad && (
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setEmployeeNumber((prev) => (prev.length < 10 ? prev + digit : prev));
                        }}
                        className="min-h-12 rounded-xl bg-[#B0CAD8]/65 hover:bg-[#9AB9CA] active:scale-95 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300/70 dark:border-slate-700 text-lg font-black text-[#0E2A47] dark:text-white transition-all cursor-pointer"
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
                      className="min-h-12 rounded-xl bg-[#ECEFF1] hover:bg-slate-200 active:scale-95 dark:bg-slate-950 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-extrabold text-slate-600 dark:text-slate-300 transition-all cursor-pointer"
                    >
                      Limpiar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setEmployeeNumber((prev) => (prev.length < 10 ? prev + '0' : prev));
                      }}
                      className="min-h-12 rounded-xl bg-[#B0CAD8]/65 hover:bg-[#9AB9CA] active:scale-95 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300/70 dark:border-slate-700 text-lg font-black text-[#0E2A47] dark:text-white transition-all cursor-pointer"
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
                      className="min-h-12 rounded-xl bg-[#E05252]/15 hover:bg-[#E05252]/25 active:scale-95 border border-[#E05252]/40 text-[#b52b2b] dark:text-red-300 flex items-center justify-center transition-all cursor-pointer"
                    >
                      <Delete className="w-5 h-5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Mandatory Password for BOTH Operators and Supervisors/Leaders/Admin */}
              <div className="space-y-1.5">
                <label
                  htmlFor="user-password-input"
                  className="text-xs sm:text-sm font-extrabold text-[#0E2A47] dark:text-slate-200 block"
                >
                  Contraseña *
                </label>
                <div className="relative">
                  <input
                    id="user-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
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
                    className="w-full min-h-13 pl-4 pr-14 rounded-xl bg-[#ECEFF1] dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-700 focus:border-[#2E75B6] text-base font-bold text-[#0E2A47] dark:text-white placeholder:text-slate-400 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-[#E05252]/12 border border-[#E05252]/40 px-3.5 py-2.5 text-xs sm:text-sm font-bold text-[#b52b2b] dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-14 rounded-xl bg-[#2E75B6] hover:bg-[#235d94] disabled:opacity-60 text-white font-black text-base shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <KeyRound className="w-5 h-5" />
                <span>
                  {isSubmitting
                    ? 'Verificando acceso...'
                    : activeTab === 'maquinista'
                      ? `Ingresar a ${selectedDepartment}`
                      : `Acceder como Líder · ${selectedDepartment}`}
                </span>
              </button>
            </form>
          </div>
        </div>
      </main>

      <footer className="py-3 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-500">
        Schivo Manufacturing Mexico SA de CV · Desarrollada por Ing. Jesus Jimenez
      </footer>
    </div>
  );
};
