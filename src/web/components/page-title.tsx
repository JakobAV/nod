import type { ReactNode } from 'react';
import { sidebarItems } from '../lib/navigation';
import './page-title.css';

const subtitles: Record<string, string> = {
  '/tasks': 'Every schedule in one place.',
};

export const pagesWithOwnHeader = new Set(['/artifacts', '/apps', '/channels']);

export function PageHeader({
  path,
  large = false,
  children,
}: {
  path: string;
  large?: boolean;
  children?: ReactNode;
}) {
  const item = sidebarItems.find((entry) => entry.path === path && entry.path !== '/');
  if (!item) return null;
  return (
    <header className={large ? 'chat-header page-header is-large' : 'chat-header page-header'}>
      <div className="chat-header-copy">
        <h1>{item.label}</h1>
        {subtitles[path] && <p>{subtitles[path]}</p>}
      </div>
      {children}
    </header>
  );
}
