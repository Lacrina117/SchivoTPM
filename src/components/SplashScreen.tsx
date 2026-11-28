import React, { useEffect, useState } from 'react';

interface SplashScreenProps {
  onFinish: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onFinish }) => {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const holdMs = prefersReducedMotion ? 800 : 2150;
    const fadeMs = 350;

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, holdMs);

    const doneTimer = window.setTimeout(() => {
      onFinish();
    }, holdMs + fadeMs);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onFinish]);

  return (
    <div
      role="status"
      aria-label="Iniciando Schivo 360"
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#0E2A47] px-6 select-none transition-all duration-350 ease-out ${
        exiting ? 'opacity-0 scale-[1.02] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div className="relative flex items-center justify-center">
        {/* Subtle expanding radar pulse ring */}
        <span
          aria-hidden="true"
          className="splash-ring-pulse absolute w-40 h-40 sm:w-48 sm:h-48 rounded-full border border-[#F59E0B]/35"
        />
        <img
          src="/icon-512.png"
          alt="Schivo 360"
          width={208}
          height={208}
          className="splash-logo-in relative w-44 h-44 sm:w-52 sm:h-52 rounded-3xl object-contain"
        />
      </div>

      <p className="splash-subtitle-in mt-3 text-xs sm:text-sm font-semibold tracking-wide text-[#C2D6E2]/90 text-center">
        Schivo Manufacturing Mexico SA de CV
      </p>

      {/* Thin progress accent bar */}
      <div className="mt-5 w-36 sm:w-44 h-1 rounded-full bg-white/10 overflow-hidden">
        <div className="splash-bar-fill h-full rounded-full bg-gradient-to-r from-[#F59E0B] to-[#92C020]" />
      </div>
    </div>
  );
};
