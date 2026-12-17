import { createRoot } from 'react-dom/client';
import { App } from './app';
import { ErrorBoundary } from './components/error-boundary';
import { watchErrors } from './lib/monitor';
import './i18n';
import './index.css';
import './lib/install';

watchErrors();
createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>);
