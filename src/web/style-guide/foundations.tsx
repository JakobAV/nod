import { useEffect, useState } from 'react';
import { BrandMark } from '../components/brand';
import { Button } from '../ui/button';
import { NodGlyph, Rise } from '../ui/motion';
import { BotAvatar, NodAvatar } from '../components/bot-avatar';
import { ServiceLogo } from '../components/service-logo';
import { FileGlyph } from '../components/attachment-glyph';
import { Cell, Grid, Section } from './parts';

const paletteToken = /^--(white|black|brand-pink|gray-\d+|pink-\d+)$/;
const paletteFamilies = [
  ['Gray', /^--gray-/],
  ['Pink', /^--(pink-|brand-pink$)/],
  ['Other', /./],
] as const;

function PaletteRows({ tokens }: { tokens: Token[] }) {
  const families = paletteFamilies.map(([label, pattern], index) => ({
    label,
    tokens: tokens.filter(
      (token) =>
        pattern.test(token.name) &&
        !paletteFamilies.slice(0, index).some(([, earlier]) => earlier.test(token.name)),
    ),
  }));
  return (
    <div className="gallery-palette">
      {families.map((family) => (
        <div key={family.label} className="gallery-palette-row">
          <span className="gallery-row-label">{family.label}</span>
          <div className="gallery-palette-swatches">
            {family.tokens.map((token) => (
              <div key={token.name} className="gallery-palette-token" title={token.value}>
                <span className="gallery-swatch" style={{ background: `var(${token.name})` }} />
                <code>{token.name.slice(2)}</code>
                <span>{token.value}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

type Token = { name: string; declared: string; value: string };

const semanticGroups = [
  [
    'Backgrounds',
    /^--(surface-|composer-background|color-bg-|fill|scrim|image-overlay|selection|dot-grid|glass)/,
  ],
  ['Text', /^--(color-text|placeholder|on-solid|image-foreground)/],
  ['Borders and focus', /^--(base$|border|accent-border|ring|focus-)/],
  ['Primary, brand and accent', /^--(primary|brand|accent|chat-sent)/],
  ['Controls', /^--(control|segment|input|switch)/],
  ['Status', /^--(destructive|error|success|warning|info)/],
  ['Charts', /^--chart-/],
  ['Shadows', /^--shadow-/],
  ['Other', /./],
] as const;

function SemanticGroups({ tokens }: { tokens: Token[] }) {
  const groups = semanticGroups.map(([label, pattern], index) => ({
    label,
    tokens: tokens.filter(
      (token) =>
        pattern.test(token.name) &&
        !semanticGroups.slice(0, index).some(([, earlier]) => earlier.test(token.name)),
    ),
  }));
  return (
    <div className="gallery-token-groups">
      {groups
        .filter((group) => group.tokens.length)
        .map((group) => (
          <section key={group.label} className="gallery-token-group">
            <h4 className="gallery-row-label">{group.label}</h4>
            <TokenList tokens={group.tokens} />
          </section>
        ))}
    </div>
  );
}

const lineToken = /^--(border|accent-border|ring|focus-border)/;

function TokenList({ tokens }: { tokens: Token[] }) {
  return (
    <div className="gallery-tokens">
      {tokens.map((token) => {
        const alias = /^var\((--[\w-]+)\)$/.exec(token.declared)?.[1];
        const color = `var(${token.name})`;
        return (
          <div key={token.name} className="gallery-token" title={token.value}>
            <span
              className="gallery-swatch"
              style={lineToken.test(token.name) ? { borderColor: color } : { background: color }}
            />
            <code>{token.name}</code>
            <span>
              {alias ? `→ ${alias}` : token.declared === token.value ? token.value : token.declared}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ColourTokens() {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const declared = new Map<string, string>();
    const themed = new Map<string, string>();
    const collect = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) {
          const selector = rule.selectorText.replace(/"/g, "'");
          const target =
            selector === ':root'
              ? declared
              : selector === `:root[data-theme='${theme}']`
                ? themed
                : undefined;
          if (!target) continue;
          for (const property of rule.style)
            if (property.startsWith('--'))
              target.set(property, rule.style.getPropertyValue(property).trim());
        } else if ('cssRules' in rule) collect((rule as CSSGroupingRule).cssRules);
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        collect(sheet.cssRules);
      } catch {
        continue;
      }
    }
    for (const [name, value] of themed) if (declared.has(name)) declared.set(name, value);
    const computed = getComputedStyle(document.documentElement);
    setTokens(
      [...declared]
        .map(([name, value]) => ({
          name,
          declared: value,
          value: computed.getPropertyValue(name).trim(),
        }))
        .filter(
          ({ value }) =>
            value && CSS.supports('color', value) && !/^(inherit|initial)$/.test(value),
        ),
    );
  }, [theme]);
  const palette = tokens.filter((token) => paletteToken.test(token.name));
  const semantic = tokens.filter((token) => !paletteToken.test(token.name));
  return (
    <>
      <h3>Palette</h3>
      <p className="gallery-note">
        Raw colours. They don’t change with the theme and only theme.css should use them.
      </p>
      <PaletteRows tokens={palette} />
      <h3>Semantic</h3>
      <p className="gallery-note">
        Named by role and used by components. Each points to a palette colour or mixes one; dark
        mode and bot colours change what they point to.
      </p>
      <SemanticGroups tokens={semantic} />
    </>
  );
}

const borders = [
  ['Active', '--border-active'],
  ['Strong', '--border-strong'],
  ['Default', '--border'],
  ['Light', '--border-light'],
  ['Faint', '--border-faint'],
] as const;

const surfaces = [
  ['Sunken', '--surface-sunken', 'Sidebar'],
  ['Base', '--surface-base', 'Page'],
  ['Raised', '--surface-raised', 'Cards, panels'],
  ['Overlay', '--surface-overlay', 'Menus, dialogs'],
] as const;

const fills = [
  ['Rest', '--fill'],
  ['Hover', '--fill-hover'],
  ['Selected', '--fill-selected'],
  ['Pressed', '--fill-pressed'],
] as const;

function Surfaces() {
  return (
    <div className="gallery-surface-steps">
      {surfaces.map(([label, color, use]) => (
        <div key={label} title={color} style={{ background: `var(${color})` }}>
          {label}
          <span>{use}</span>
        </div>
      ))}
    </div>
  );
}

function Fills() {
  return (
    <div className="gallery-surfaces">
      {surfaces.map(([surface, background]) => (
        <figure key={surface} style={{ background: `var(${background})` }}>
          <figcaption>{surface}</figcaption>
          {fills.map(([label, color]) => (
            <span
              key={label}
              title={color}
              style={{ background: `var(${color})`, borderColor: 'transparent' }}
            >
              {label}
            </span>
          ))}
        </figure>
      ))}
    </div>
  );
}

function Borders() {
  return (
    <div className="gallery-surfaces">
      {surfaces.map(([surface, background]) => (
        <figure key={surface} style={{ background: `var(${background})` }}>
          <figcaption>{surface}</figcaption>
          {borders.map(([label, color]) => (
            <span key={label} title={color} style={{ borderColor: `var(${color})` }}>
              {label}
            </span>
          ))}
        </figure>
      ))}
    </div>
  );
}

const shadows = [
  ['Control', 'var(--shadow-control)'],
  ['Card', 'var(--edge), var(--shadow-card)'],
  ['Composer', 'var(--edge), var(--shadow-composer)'],
  ['Composer focus', 'var(--edge-focus), var(--shadow-composer-focus)'],
  ['Menu', 'var(--edge), var(--shadow-menu)'],
  ['Dialog', 'var(--edge), var(--shadow-dialog)'],
] as const;

function Shadows() {
  return (
    <div className="gallery-shadows">
      {shadows.map(([label, boxShadow]) => (
        <div key={label} title={boxShadow} style={{ boxShadow }}>
          {label}
        </div>
      ))}
    </div>
  );
}

const textSizes = [
  ['--font-size-display', 'Welcome, sign-in and large numbers'],
  ['--font-size-title', 'Pages and dialogs'],
  ['--font-size-heading', 'Sections, cards and chat names'],
  ['--font-size-chat', 'Messages and the composer'],
  ['--font-size-body', 'Controls, rows and paragraphs'],
  ['--font-size-caption', 'Details, badges and hints'],
] as const;

function TextSizes() {
  return (
    <div className="gallery-text-sizes">
      {textSizes.map(([size, use]) => (
        <div key={size}>
          <code>{size}</code>
          <span style={{ fontSize: `var(${size})` }}>{use}</span>
        </div>
      ))}
    </div>
  );
}

const files = [
  ['report.pdf', 'application/pdf'],
  ['workflow.n8n.json', 'application/json'],
] as const;

export function ColourPage() {
  return (
    <>
      <Section title="Tokens">
        <ColourTokens />
      </Section>
      <Section title="Surfaces">
        <Surfaces />
      </Section>
      <Section title="Fills">
        <Fills />
      </Section>
      <Section title="Borders">
        <Borders />
      </Section>
      <Section title="Shadows">
        <Shadows />
      </Section>
    </>
  );
}

export function TextSizesPage() {
  return (
    <Section>
      <TextSizes />
    </Section>
  );
}

export function AvatarsPage() {
  return (
    <>
      <Section title="NodAvatar">
        <Grid>
          {(['sm', 'md', 'lg'] as const).map((size) => (
            <Cell key={size} label={size}>
              <NodAvatar size={size} />
            </Cell>
          ))}
        </Grid>
      </Section>
      <Section title="BotAvatar">
        <Grid>
          {(['sm', 'md', 'lg', 'hero'] as const).map((size) => (
            <Cell key={size} label={`letter · ${size}`}>
              <BotAvatar name="Research" avatar="" size={size} />
            </Cell>
          ))}
          <Cell label="emoji mark">
            <BotAvatar name="Travel" avatar="✈️" size="lg" />
          </Cell>
          <Cell label="empty name">
            <BotAvatar name="" avatar="" size="lg" />
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

export function LogosPage() {
  return (
    <>
      <Section title="ServiceLogo">
        <Grid>
          {['gmail', 'googlecalendar', 'googledrive', 'discord'].map((slug) => (
            <Cell key={slug} label={slug}>
              <ServiceLogo slug={slug} size="xl" />
            </Cell>
          ))}
          <Cell label="Unknown (fallback)">
            <ServiceLogo slug="not-a-service" size="xl" />
          </Cell>
        </Grid>
      </Section>
      <Section title="FileGlyph">
        <Grid>
          {files.map(([fileName, mimeType]) => (
            <Cell key={fileName} label={fileName}>
              <FileGlyph name={fileName} mimeType={mimeType} size="lg" />
            </Cell>
          ))}
        </Grid>
      </Section>
    </>
  );
}

export function BrandPage() {
  const [shown, setShown] = useState(true);
  return (
    <>
      <Section title="Brand">
        <Grid>
          <Cell label="BrandMark">
            <BrandMark />
          </Cell>
          <Cell label="BrandMark small">
            <BrandMark small />
          </Cell>
          {(['idle', 'thinking', 'still', 'bounce'] as const).map((mode) => (
            <Cell key={mode} label={`NodGlyph ${mode}`}>
              <NodGlyph size={48} mode={mode} />
            </Cell>
          ))}
          <Cell label="NodGlyph progress 40%">
            <NodGlyph size={48} mode="bounce" progress={0.4} />
          </Cell>
          <Cell label="NodGlyph waiting">
            <NodGlyph size={48} mode="bounce" progress={0.4} waiting />
          </Cell>
        </Grid>
      </Section>
      <Section title="Rise">
        <p className="gallery-note">
          Items rise in one after another. Hide them, then show them again.
        </p>
        <div>
          <Button variant="secondary" onClick={() => setShown((current) => !current)}>
            {shown ? 'Hide' : 'Show'}
          </Button>
        </div>
        <div className="gallery-stack">
          {['First', 'Second', 'Third'].map((label, index) => (
            <Rise key={label} show={shown} index={index}>
              {label}
            </Rise>
          ))}
        </div>
      </Section>
    </>
  );
}
