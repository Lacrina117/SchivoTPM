import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';

// Recover automatically if a Vercel deployment replaces hashed JS/CSS chunks while a tablet is open
window.addEventListener('vite:preloadError', (event) => {
  const guardKey = 'schivo_chunk_reload_once';
  try {
    if (!sessionStorage.getItem(guardKey)) {
      sessionStorage.setItem(guardKey, '1');
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // Ignore storage errors
  }
});

// Auto-update Service Worker in background when connectivity is detected
registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    // Check for new versions automatically when network returns and periodically every 30 min
    window.addEventListener('online', () => {
      void registration.update();
    });
    window.setInterval(() => {
      if (navigator.onLine) {
        void registration.update();
      }
    }, 30 * 60 * 1000);
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
