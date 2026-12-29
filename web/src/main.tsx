import { StrictMode, Suspense, lazy, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-400-italic.css';
import '@fontsource/roboto/latin-500.css';
import '@fontsource/roboto/latin-600.css';
import '@fontsource/roboto/latin-700.css';
import './index.css';
import { Gate } from './account/Gate';
import { Documents } from './documents/Documents';
import { docId, onMove } from './library';
import { startSession } from './session';
import { CrashGuard } from './components/CrashGuard';
import { Tooltips } from './components/Tooltips';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

/** The editor is loaded when a document is opened. */
const App = lazy(() => import('./App').then((m) => ({ default: m.App })));

const Page = () => {
  const doc = useSyncExternalStore(onMove, docId);
  return doc ? (
    <Suspense fallback={null}>
      <App key={doc} />
    </Suspense>
  ) : (
    <Documents />
  );
};
// Going back from a document lets go of it, which takes loading the page.
let was = docId();
onMove(() => {
  if (was && docId() !== was) window.location.reload();
  was = docId();
});

startSession();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashGuard>
      <Gate>
        <Page />
      </Gate>
      <Tooltips />
    </CrashGuard>
  </StrictMode>
);
