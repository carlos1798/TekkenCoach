import './index.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isWebEdition } from './lib/assets';
import { setupDesktop } from './lib/desktop';

setupDesktop();

async function bootstrap() {
  if (isWebEdition) {
    const { installWebEdition } = await import('./lib/webEdition');
    await installWebEdition();
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

void bootstrap();
