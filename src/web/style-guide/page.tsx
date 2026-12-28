import './page.css';
import '../components/action-card.css';
import '../components/bots.css';
import '../components/desktop-update-toast.css';
import '../components/integration-card.css';
import '../components/account-settings.css';
import '../ui/time-picker.css';
import '../components/answer-choices.css';
import '../components/artifact-drawer.css';
import '../components/bot-avatar.css';
import '../components/bot-settings.css';
import '../components/bot-work.css';
import '../components/brand.css';
import '../components/bug-report-card.css';
import '../components/choice.css';
import '../components/clay-avatar-dialog.css';
import '../components/desktop-update-button.css';
import '../components/feedback-diagnostics.css';
import '../components/feedback-discovery.css';
import '../components/inline-name.css';
import '../components/live-line.css';
import '../components/media-players.css';
import '../components/meet-nods.css';
import '../components/message-presentation.css';
import '../components/model-choices.css';
import '../components/page-title.css';
import '../components/recording-seek.css';
import '../components/schedule-ideas.css';
import '../components/service-logo.css';
import '../components/settings-subpage.css';
import '../components/sidebar.css';
import '../components/task-mark.css';
import '../components/task-stack.css';
import '../components/work-dialog.css';
import '../pages/tasks.css';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '../ui/button';
import { SegmentedControl } from '../ui/segmented-control';
import { BrandMark } from '../components/brand';
import { groups, pages } from './pages';

const pseudoStates = {
  hover: 'pseudo-hover',
  active: 'pseudo-active',
  'focus-visible': 'pseudo-focus-visible',
  'focus-within': 'pseudo-focus-within',
  focus: 'pseudo-focus',
} as const;
const pseudoPattern = /:(hover|active|focus-visible|focus-within|focus)(?![\w-])/g;
const pseudoTest = new RegExp(pseudoPattern.source);

function forcedRules(rules: CSSRuleList, wrap: (text: string) => string, out: string[]) {
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule) {
      if (!pseudoTest.test(rule.selectorText) || rule.selectorText.includes('data-focus-input'))
        continue;
      const selector = rule.selectorText.replace(
        pseudoPattern,
        (_, state: keyof typeof pseudoStates) => `.${pseudoStates[state]}`,
      );
      out.push(wrap(`${selector} { ${rule.style.cssText} }`));
    } else if (rule instanceof CSSMediaRule) {
      forcedRules(rule.cssRules, (text) => wrap(`@media ${rule.conditionText} { ${text} }`), out);
    } else if (rule instanceof CSSSupportsRule) {
      forcedRules(
        rule.cssRules,
        (text) => wrap(`@supports ${rule.conditionText} { ${text} }`),
        out,
      );
    } else if (rule instanceof CSSLayerBlockRule) {
      forcedRules(rule.cssRules, (text) => wrap(`@layer ${rule.name} { ${text} }`), out);
    } else if (rule instanceof CSSImportRule && rule.styleSheet) {
      forcedRules(rule.styleSheet.cssRules, wrap, out);
    }
  }
}

function usePseudoStates() {
  useEffect(() => {
    const style = document.createElement('style');
    style.dataset.componentsPseudo = '';
    let frame = 0;
    const build = () => {
      const out: string[] = [];
      for (const sheet of document.styleSheets) {
        if (sheet.ownerNode === style) continue;
        try {
          forcedRules(sheet.cssRules, (text) => text, out);
        } catch {
          continue;
        }
      }
      style.textContent = out.join('\n');
    };
    document.head.append(style);
    build();
    const observer = new MutationObserver((records) => {
      if (records.every((record) => [...record.addedNodes].every((node) => node === style))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(build);
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      style.remove();
    };
  }, []);
}

function useHash() {
  return useSyncExternalStore(
    (change) => {
      window.addEventListener('hashchange', change);
      return () => window.removeEventListener('hashchange', change);
    },
    () => window.location.hash.slice(1),
  );
}

const themes = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function StyleGuide() {
  usePseudoStates();
  const hash = useHash();
  const { id, title, ownHeader, Page } = pages.find((page) => page.id === hash) ?? pages[0];
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);
  return (
    <div className="gallery">
      <nav className="gallery-nav" aria-label="Style guide">
        <div className="gallery-brand">
          <BrandMark small />
          <strong>Nod style guide</strong>
        </div>
        <SegmentedControl
          aria-label="Theme"
          className="gallery-theme"
          value={theme}
          options={themes}
          onValueChange={setTheme}
        />
        {groups.map((group) => (
          <section key={group.title} aria-label={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.pages.map((page) => (
                <li key={page.id}>
                  <a href={`#${page.id}`} aria-current={page.id === id ? 'page' : undefined}>
                    {page.title}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
      {ownHeader ? (
        <Page />
      ) : (
        <main key={id} className="gallery-main">
          <h1 className="gallery-title">{title}</h1>
          <Page />
        </main>
      )}
    </div>
  );
}
