import { useEffect, useRef, type MouseEvent } from 'react';
import { settingsSections } from '../lib/settings-sections';
import type { AccountTab } from './account-menu';
import {
  BellIcon,
  BrainIcon,
  GaugeIcon,
  KeyIcon,
  ListChecksIcon,
  MicrophoneIcon,
  MonitorIcon,
  GearIcon,
  ShieldCheckIcon,
  VaultIcon,
} from '../ui/common-icons';
import { usePageData } from '../hooks/use-page-data';
import { modelsNeedAttention, type ModelsResponse } from '../../shared/models';
import '../pages/usage.css';

const plain = (event: MouseEvent) =>
  !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);

const sectionIcons = {
  general: GearIcon,
  notifications: BellIcon,
  models: KeyIcon,
  voice: MicrophoneIcon,
  memory: BrainIcon,
  skills: ListChecksIcon,
  computer: MonitorIcon,
  privacy: ShieldCheckIcon,
  usage: GaugeIcon,
  vault: VaultIcon,
};
const sections = settingsSections.map((item) => ({ ...item, icon: sectionIcons[item.id] }));
const groups = [
  sections.filter((item) => item.id !== 'usage' && item.id !== 'vault'),
  sections.filter((item) => item.id === 'usage' || item.id === 'vault'),
];

export function SettingsNav({
  active,
  onSection,
}: {
  active: string;
  onSection(tab: AccountTab, trigger: HTMLElement): void;
}) {
  const models = usePageData<ModelsResponse>('/api/models').data;
  const modelsAttention = !!models && modelsNeedAttention(models.connections);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current
      ?.querySelector('[aria-current]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <nav ref={nav} className="settings-nav" aria-label="Settings sections">
      {groups.map((group, index) => (
        <ul key={index} className={index ? 'settings-nav-ruled' : undefined}>
          {group.map((item) => (
            <li key={item.id}>
              <a
                href={item.path}
                className="settings-nav-item"
                aria-current={active === item.id ? 'true' : undefined}
                onClick={(event) => {
                  if (!plain(event)) return;
                  event.preventDefault();
                  onSection(item.label, event.currentTarget);
                }}
              >
                <item.icon size="nav" aria-hidden="true" />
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
      ))}
    </nav>
  );
}
