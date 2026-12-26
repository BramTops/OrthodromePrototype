import { Analytics } from '@vercel/analytics/react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { listenForClicks } from './ui/sound';
import { listenForTooltips } from './ui/tooltip';
import './ui/styles.css';

listenForClicks();
listenForTooltips();
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <Analytics />
  </>,
);
