import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { FloatingPill } from './pages/FloatingPill';
import { hasBridge } from './lib/bridge';

const isPill = window.location.hash.startsWith('#/pill');

function NoBridge() {
  return (
    <div className="grid h-full place-items-center p-10 text-center text-neutral-400">
      <div>
        <p className="text-sm font-medium text-neutral-200">VoxFlow must run inside its desktop shell.</p>
        <p className="mt-1 text-xs">Start it with <code className="font-mono text-neutral-300">npm run dev</code>.</p>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{!hasBridge ? <NoBridge /> : isPill ? <FloatingPill /> : <App />}</StrictMode>,
);
