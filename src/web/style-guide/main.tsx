import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeFocusVisibility } from '../lib/focus';
import '../lib/fonts';
import '../components/dialog.css';
import '../styles.css';
import '../components/tabs.css';
import '../theme.css';
import '../components/connect-row.css';
import '../components/search-picker.css';
import '../components/action-menu.css';
import '../components/tooltip.css';
import { StyleGuide } from './page';

initializeFocusVisibility();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StyleGuide />
  </StrictMode>,
);
