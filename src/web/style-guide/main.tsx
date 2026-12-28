import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeFocusVisibility } from '../lib/focus';
import '../lib/fonts';
import '../ui/dialog.css';
import '../styles.css';
import '../ui/tabs.css';
import '../theme.css';
import '../components/connect-row.css';
import '../ui/select.css';
import '../ui/action-menu.css';
import '../ui/tooltip.css';
import { StyleGuide } from './page';
import { startSampleServer } from './sample-server';
import { TooltipProvider } from '../ui/tooltip';

initializeFocusVisibility();
startSampleServer();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <StyleGuide />
    </TooltipProvider>
  </StrictMode>,
);
