import { createRoot } from 'react-dom/client';
import { App } from './app';
import './i18n';
import './index.css';
import './lib/install';

createRoot(document.getElementById('root')!).render(<App />);
