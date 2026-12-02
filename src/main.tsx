import { createRoot } from 'react-dom/client';
import App from './App';
import { captureInstallPrompt } from './state/store';
import './styles.css';

window.addEventListener('beforeinstallprompt', captureInstallPrompt);

const el = document.getElementById('root');
if (el) createRoot(el).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}