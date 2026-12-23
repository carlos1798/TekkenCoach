import './index.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { I18nProvider } from './i18n';
import { isWebEdition } from './lib/assets';
import { setupDesktop } from './lib/desktop';
import { applyReducedMotion } from './lib/preferences';

setupDesktop();
applyReducedMotion();

async function bootstrap() {
  if (isWebEdition) {
    const { installWebEdition } = await import('./lib/webEdition');
    await installWebEdition();
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <I18nProvider>
        <App />
      </I18nProvider>
    </React.StrictMode>
  );
}

void bootstrap();
