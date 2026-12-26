import './page.css';
import '../components/action-card.css';
import '../components/bots.css';
import '../components/desktop-update-toast.css';
import '../components/integration-card.css';
import '../components/account-settings.css';
import '../ui/time-picker.css';
import '../pages/chat.css';
import '../components/answer-choices.css';
import '../components/artifact-drawer.css';
import '../components/bot-avatar.css';
import '../components/bot-mentions.css';
import '../components/bot-settings.css';
import '../components/bot-work.css';
import '../components/brand.css';
import '../components/bug-report-card.css';
import '../components/chat-search.css';
import '../components/chat-tools.css';
import '../components/choice.css';
import '../components/clay-avatar-dialog.css';
import '../components/composer.css';
import '../components/desktop-update-button.css';
import '../components/feedback-diagnostics.css';
import '../components/feedback-discovery.css';
import '../components/inline-name.css';
import '../components/live-line.css';
import '../components/media-players.css';
import '../components/meet-nods.css';
import '../components/message-actions.css';
import '../components/message-link-tooltip.css';
import '../components/message-presentation.css';
import '../components/message.css';
import '../components/model-choices.css';
import '../components/recording-seek.css';
import '../components/schedule-ideas.css';
import '../components/service-logo.css';
import '../components/sidebar.css';
import '../components/task-mark.css';
import '../components/task-stack.css';
import '../components/voice-recorder.css';
import '../components/work-dialog.css';
import '../pages/tasks.css';
import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from 'react';
import { Button, Toggle, ToggleGroup } from '../ui/ui';
import { BrandMark } from '../components/brand';
import { CardsPage } from './cards';
import { ControlsPage } from './controls';
import { FeedbackPage } from './feedback';
import { FoundationsPage } from './foundations';
import { IconsPage } from './icons';
import { OverlaysPage } from './overlays';
import { pages, type PageId } from './parts';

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

const content: Record<Exclude<PageId, 'icons'>, ComponentType> = {
  foundations: FoundationsPage,
  controls: ControlsPage,
  overlays: OverlaysPage,
  feedback: FeedbackPage,
  cards: CardsPage,
};

function GuidePage({ id, title }: { id: Exclude<PageId, 'icons'>; title: string }) {
  const Content = content[id];
  return (
    <main className="gallery-main">
      <header className="gallery-intro">
        <h1>{title}</h1>
      </header>
      <Content />
    </main>
  );
}

export function StyleGuide() {
  usePseudoStates();
  const hash = useHash();
  const page =
    pages.find(
      ({ id, sections }) => id === hash || sections.some(([section]) => section === hash),
    ) ?? pages[0];
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  useLayoutEffect(() => {
    const section = hash === page.id ? null : document.getElementById(hash);
    if (section) section.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [hash, page.id]);
  return (
    <div className="gallery">
      <nav className="gallery-nav" aria-label="Style guide">
        <div className="gallery-brand">
          <BrandMark small />
          <strong>Nod style guide</strong>
        </div>
        <ToggleGroup
          aria-label="Theme"
          className="settings-segmented gallery-theme"
          value={[theme]}
          onValueChange={([next]) => next && setTheme(next)}
        >
          {['light', 'dark'].map((value) => (
            <Toggle key={value} value={value} render={<Button size="sm" variant="ghost" />}>
              {value === 'light' ? 'Light' : 'Dark'}
            </Toggle>
          ))}
        </ToggleGroup>
        <ol>
          {pages.map(({ id, title, sections }) => (
            <li key={id}>
              <a href={`#${id}`} aria-current={id === page.id ? 'page' : undefined}>
                {title}
              </a>
              {sections.length > 0 && (
                <ol>
                  {sections.map(([section, label]) => (
                    <li key={section}>
                      <a href={`#${section}`}>{label}</a>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ol>
      </nav>
      {page.id === 'icons' ? (
        <IconsPage />
      ) : (
        <GuidePage key={page.id} id={page.id} title={page.title} />
      )}
    </div>
  );
}
