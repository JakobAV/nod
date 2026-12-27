import { MonitorIcon } from '../ui/icons';
import { BrowserScreen } from '../components/browser-screen';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { useBrowserState } from '../hooks/use-browser-state';
import './browser.css';

export function BrowserWindow() {
  const { data, error, browserStopped } = useBrowserState();
  return (
    <main className="browser-window">
      <header className="browser-window-heading">
        <div>
          <MonitorIcon size="lg" />
          <h1>Workspace browser</h1>
        </div>
      </header>
      {error && <Notice>{error}</Notice>}
      {!data && !error && <Loading label="Opening the browser view…" />}
      <BrowserScreen data={data} onStopped={browserStopped} />
    </main>
  );
}
