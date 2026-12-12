import type { MouseEvent } from 'react';
import { settingsSections } from './account-settings';
import type { AccountControls } from './account-menu';
import { Gauge, Vault } from './icons';
import { usePageData } from '../hooks/use-page-data';
import { modelsNeedAttention, type ModelsResponse } from '../../shared/models';

const plain = (event: MouseEvent) =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);

const settingsPages = [
  { path: '/usage', label: 'Usage', icon: Gauge },
  { path: '/vault', label: 'Vault', icon: Vault },
] as const;

export function SettingsNav({
  path,
  account,
  onNavigate,
}: {
  path: string;
  account?: AccountControls;
  onNavigate(path: string): void;
}) {
  const models = usePageData<ModelsResponse>('/api/models').data;
  const modelsAttention = !!models && modelsNeedAttention(models.connections);
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <div className="settings-nav-links">
        {account && (
          <ul>
            {settingsSections.map((item) => (
              <li key={item.id}>
                <a
                  href={item.path}
                  className="settings-nav-item"
                  aria-current={path === item.path ? 'page' : undefined}
                  onClick={(event) => {
                    if (!plain(event)) return;
                    event.preventDefault();
                    account.onSettings(item.label, event.currentTarget);
                  }}
                >
                  <item.icon size={16} aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.id === 'models' && modelsAttention && (
                    <span className="settings-nav-attention">
                      <span className="sr-only">Needs attention</span>
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}
        <ul className="settings-nav-ruled">
          {settingsPages.map((item) => (
            <li key={item.path}>
              <a
                href={item.path}
                className="settings-nav-item"
                aria-current={path === item.path ? 'page' : undefined}
                onClick={(event) => {
                  if (!plain(event)) return;
                  event.preventDefault();
                  onNavigate(item.path);
                }}
              >
                <item.icon size={16} aria-hidden="true" />
                <span>{item.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
