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
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#091626] bg-precision-grid px-6 select-none transition-opacity duration-300 ease-out ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="relative flex items-center justify-center">
        <span
          aria-hidden="true"
          className="splash-ring-pulse absolute w-36 h-36 sm:w-44 sm:h-44 rounded-full border border-[#92C020]/30"
        />
        <img
          src="/icon-512.png"
          alt="Schivo 360"
          width={168}
          height={168}
          className="splash-logo-in relative w-36 h-36 sm:w-44 sm:h-44 rounded-2xl object-contain shadow-2xl ring-1 ring-white/10"
        />
      </div>

      <p className="splash-subtitle-in mt-5 text-xs font-medium tracking-[0.14em] uppercase text-slate-300/85 text-center">
        Schivo Manufacturing Mexico
      </p>

      {/* Hairline precision progress indicator */}
      <div className="mt-4 w-36 sm:w-44 h-0.5 rounded-full bg-white/10 overflow-hidden">
        <div className="splash-bar-fill h-full rounded-full bg-[#92C020]" />
      </div>
    </div>
  );
};
