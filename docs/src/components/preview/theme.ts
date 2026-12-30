import theme from '../../../../src/web/theme.css?raw';
import tones from '../../../../src/web/tones.css?raw';

const appTheme = theme + '\n' + tones;

const dark = ":root[data-theme='dark']";

function scope(selector: string) {
  if (selector === ':root') return '.np';
  if (selector === dark) return ".np[data-theme='dark']";
  const tone = (rest: string) => rest.startsWith(':is(.app-shell') || rest.startsWith('.app-shell');
  if (selector.startsWith(`${dark} `) && tone(selector.slice(dark.length + 1)))
    return `.np[data-theme='dark'] ${selector.slice(dark.length + 1)}`;
  if (tone(selector)) return `.np ${selector}`;
  return null;
}

function topLevelRules(css: string) {
  const rules: { selector: string; body: string }[] = [];
  let depth = 0;
  let start = 0;
  let selector = '';
  for (let index = 0; index < css.length; index++) {
    const char = css[index];
    if (char === '{') {
      if (depth === 0) {
        selector = css.slice(start, index).trim();
        start = index + 1;
      }
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) {
        rules.push({ selector, body: css.slice(start, index) });
        start = index + 1;
      }
    }
  }
  return rules;
}

function scopeRules(css: string): string {
  return topLevelRules(css)
    .flatMap((rule) => {
      if (rule.selector.startsWith('@media (min-resolution'))
        return [`${rule.selector}{${scopeRules(rule.body)}}`];
      const selector = scope(rule.selector);
      return selector ? [`${selector}{${rule.body}}`] : [];
    })
    .join('\n');
}

export const previewTokens = scopeRules(appTheme);
