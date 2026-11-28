import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App';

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
    <App />
  </StrictMode>
);
