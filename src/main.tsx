import { Analytics } from '@vercel/analytics/react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { listenForClicks } from './ui/sound';
import './ui/styles.css';

listenForClicks();
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <Analytics />
  </>,
);
