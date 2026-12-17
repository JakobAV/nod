import type {
  PreviewArtifact,
  PreviewChat,
  PreviewChoices,
  PreviewScript,
  PreviewStep,
} from './script';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function richText(target: Element, text: string) {
  target.replaceChildren();
  text.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
    if (!part) return;
    if (part.startsWith('**') && part.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      target.append(strong);
    } else target.append(part);
  });
}

function element(tag: string, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(index: number) {
  return element('span', 'choice-card-badge', String.fromCharCode(65 + index));
}

const sheetIcon =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/></svg>';

const docIcon =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>';

function artifactCard(artifact: PreviewArtifact) {
  const card = element('div', 'np-artifact');
  const preview = element('span', 'np-artifact-preview');
  if (artifact.kind === 'doc') {
    card.classList.add('is-doc');
    const page = element('span', 'np-artifact-page');
    page.append(element('span', 'np-artifact-title', artifact.title));
    artifact.lines.forEach((line) => page.append(element('span', '', line)));
    preview.append(page);
  } else {
    const sheet = element('span', 'np-artifact-sheet');
    [artifact.columns, ...artifact.rows].forEach((cells, index) => {
      const row = element('span', index ? 'np-artifact-row' : 'np-artifact-row is-head');
      cells.forEach((cell) => row.append(element('span', '', cell)));
      sheet.append(row);
    });
    preview.append(sheet);
  }
  const details = element('span', 'np-artifact-details');
  const icon = element('span', 'np-artifact-icon');
  icon.innerHTML = artifact.kind === 'doc' ? docIcon : sheetIcon;
  const text = element('span', 'np-artifact-text');
  text.append(
    element('span', 'np-artifact-name', artifact.name),
    element('span', 'np-artifact-meta', artifact.meta),
  );
  details.append(icon, text);
  card.append(preview, details);
  return card;
}

const idleWords = [
  'Nodding along…',
  'Following the thread…',
  'Joining the dots…',
  'Lining things up…',
  'Squinting at the details…',
];

function stillWorking(steps: PreviewStep[], index: number) {
  const next = steps.slice(index + 1).find((step) => step.type !== 'pause' && step.type !== 'sub');
  return next?.type === 'work' || next?.type === 'reply';
}

function choiceCard(choices: PreviewChoices) {
  const card = element('section', 'action-card choice-card');
  const heading = element('div', 'choice-card-heading');
  const title = element('div', 'choice-card-title');
  const text = element('div', 'message-text');
  text.append(element('p', '', choices.title));
  title.append(text);
  heading.append(title);
  const list = element('div', 'choice-card-list');
  choices.options.forEach((option, index) => {
    const row = element('span', 'choice-card-row');
    row.append(badge(index), element('span', 'choice-card-copy', option));
    list.append(row);
  });
  card.append(heading, list);
  return card;
}

type PaperModule = typeof import('../../../../src/web/lib/clay/avatar.js');
let paper: Promise<PaperModule | null> | null = null;

function loadPaper() {
  paper ??= import('../../../../src/web/lib/clay/avatar.js').then(
    (module) =>
      new Promise<PaperModule | null>((resolve) => {
        if (typeof WebGL2RenderingContext === 'undefined') return resolve(null);
        const stop = module.subscribeClayAvailability(() => {
          stop();
          resolve(module.clayAvailable() ? module : null);
        });
      }),
    () => null,
  );
  return paper;
}

const cursorDrawing =
  '<svg width="18" height="22" viewBox="0 0 18 22" aria-hidden="true"><path d="M1.5 1.5v16.2l4.1-3.9 2.7 6.2 2.9-1.3-2.7-6h5.9z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';

const switching = Symbol('switching');

function plainText(text: string) {
  return text.replace(/\*\*/g, '');
}

class Player {
  private root: HTMLElement;
  private script: PreviewScript;
  private messages: HTMLElement;
  private scroll: HTMLElement;
  private composer: HTMLElement;
  private input: HTMLElement;
  private send: HTMLElement;
  private working: HTMLElement;
  private step: HTMLElement;
  private initial: { messages: string; subs: Map<HTMLElement, string> };
  private visible = false;
  private wake: (() => void) | null = null;
  private draft = '';
  private instant = false;
  private paper: { destroy(): void } | null = null;
  private cursor: HTMLElement | null = null;
  private chats: Record<string, PreviewChat>;
  private pending: HTMLElement | null = null;
  private look: { paper: string; src?: string } | null = null;
  private running = false;
  private idle = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.script = JSON.parse(root.dataset.npScript ?? '{"steps":[]}');
    this.chats = JSON.parse(root.dataset.npChats ?? '{}');
    root
      .querySelectorAll<HTMLElement>('[data-np-chat]')
      .forEach((item) => item.addEventListener('click', () => this.open(item)));
    this.messages = root.querySelector('[data-np-messages]')!;
    this.scroll = this.messages.closest('.conversation-scroll')!;
    this.composer = root.querySelector('[data-np-composer]')!;
    this.input = root.querySelector('[data-np-input]')!;
    this.send = this.composer.querySelector('.send-button')!;
    this.working = root.querySelector('[data-np-working]')!;
    this.step = root.querySelector('[data-np-step]')!;
    this.initial = {
      messages: this.messages.innerHTML,
      subs: new Map(
        [...root.querySelectorAll<HTMLElement>('[data-np-sub]')].map((el) => [
          el,
          el.textContent ?? '',
        ]),
      ),
    };
    root.classList.add('is-offscreen');
    new IntersectionObserver(
      ([entry]) => {
        this.visible = entry.intersectionRatio >= 0.4;
        const onScreen = entry.isIntersecting;
        root.classList.toggle('is-offscreen', !onScreen);
        (this.paper as { setPaused?: (p: boolean) => void } | null)?.setPaused?.(!onScreen);
        if (this.visible) this.wake?.();
      },
      { threshold: [0, 0.4] },
    ).observe(root);
  }

  private template(role: 'user' | 'assistant') {
    const template = this.root.querySelector<HTMLTemplateElement>(
      `template[data-np-template="${role}"]`,
    )!;
    return template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  }

  private async wait(ms: number) {
    if (this.instant) return;
    let left = ms;
    while (left > 0) {
      if (this.pending) throw switching;
      if (!this.visible) await new Promise<void>((resolve) => (this.wake = resolve));
      if (this.pending) throw switching;
      const start = performance.now();
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, left)));
      left -= performance.now() - start;
    }
    if (this.pending) throw switching;
  }

  private follow() {
    this.scroll.scrollTo({
      top: this.scroll.scrollHeight,
      behavior: this.instant ? 'auto' : 'smooth',
    });
  }

  private async animateAvatar() {
    if (this.paper || this.instant) return;
    const [character, color] = (this.working.dataset.npPaper ?? '').split(':');
    const slot = this.working.querySelector<HTMLElement>('.av');
    if (!character || !color || !slot) return;
    const module = await loadPaper();
    if (!module || this.paper || !slot.isConnected) return;
    const host = element('span', 'av-live');
    slot.append(host);
    this.paper = module.createAvatar(host, { character, color, state: 'thinking' });
    (this.paper as { setPaused?: (p: boolean) => void } | null)?.setPaused?.(!this.visible);
    setTimeout(() => slot.classList.add('av-playing'), 400);
  }

  private setSub(chat: string | undefined, text: string) {
    if (!chat) return;
    const sub = this.root.querySelector<HTMLElement>(`[data-np-sub="${chat}"]`);
    if (sub) sub.textContent = plainText(text);
  }

  private renderDraft(caret: boolean) {
    const working = this.composer.hasAttribute('data-working');
    if (!this.draft) {
      this.input.className = 'is-editor-empty';
      this.input.textContent = working
        ? (this.composer.dataset.workingPlaceholder ?? '')
        : (this.composer.dataset.placeholder ?? '');
      this.send.setAttribute('data-disabled', '');
      return;
    }
    this.input.className = '';
    this.input.textContent = this.draft;
    if (caret) {
      const mark = document.createElement('span');
      mark.className = 'composer-caret';
      this.input.append(mark);
    }
    this.send.removeAttribute('data-disabled');
  }

  private append(
    role: 'user' | 'assistant',
    text: string,
    choices?: PreviewChoices,
    artifact?: PreviewArtifact,
  ) {
    const message = this.template(role);
    richText(message.querySelector('.message-text p')!, text);
    const body = message.querySelector('.message-body')!;
    if (artifact) body.append(artifactCard(artifact));
    if (choices) body.append(choiceCard(choices));
    if (!this.instant) message.setAttribute('data-np-new', '');
    this.messages.insertBefore(message, this.working);
    this.follow();
  }

  private async click(target: Element | undefined) {
    const frame = this.root.querySelector<HTMLElement>('.np-frame');
    if (this.instant || !target || !frame) return;
    if (!this.cursor) {
      this.cursor = frame.appendChild(element('span', 'np-cursor'));
      this.cursor.innerHTML = cursorDrawing;
    }
    const cursor = this.cursor;
    const box = frame.getBoundingClientRect();
    const scale = box.width / frame.offsetWidth || 1;
    const spot = target.getBoundingClientRect();
    const x = (spot.left - box.left) / scale + 34;
    const y = (spot.top - box.top + spot.height / 2) / scale;
    cursor.style.transition = 'none';
    cursor.style.translate = `${x + 150}px ${y + 110}px`;
    cursor.getBoundingClientRect();
    cursor.style.transition = '';
    cursor.setAttribute('data-on', '');
    cursor.style.translate = `${x}px ${y}px`;
    await this.wait(850);
    cursor.setAttribute('data-press', '');
    await this.wait(140);
    cursor.removeAttribute('data-press');
  }

  private async choose(index: number) {
    const cards = this.messages.querySelectorAll('.choice-card');
    const card = cards[cards.length - 1];
    if (!card) return;
    const rows = [...card.querySelectorAll('.choice-card-row')];
    await this.click(rows[index]?.querySelector('.choice-card-copy') ?? rows[index]);
    rows[index]?.setAttribute('data-chosen', '');
    await this.wait(650);
    card.classList.add('action-card-settled');
    rows.forEach((row, rowIndex) => {
      if (rowIndex !== index) return row.remove();
      row.removeAttribute('data-chosen');
      row.classList.add('choice-card-chosen');
      row.querySelector('.choice-card-badge')?.setAttribute('data-on', '');
    });
    await this.wait(500);
    this.cursor?.removeAttribute('data-on');
  }

  private async run(step: PreviewStep, busy = false) {
    switch (step.type) {
      case 'compose':
        for (let index = 1; index <= step.text.length; index++) {
          this.draft = step.text.slice(0, index);
          if (!this.instant) {
            this.renderDraft(true);
            await this.wait(step.text[index - 1] === ' ' ? 55 : 32 + ((index * 7) % 23));
          }
        }
        this.renderDraft(!this.instant);
        await this.wait(450);
        return;
      case 'send':
        this.append('user', step.text ?? this.draft);
        this.draft = '';
        this.renderDraft(false);
        await this.wait(500);
        return;
      case 'work':
        this.step.textContent = step.step;
        if (this.working.hidden) {
          this.working.hidden = false;
          if (!this.instant) {
            this.working.removeAttribute('data-np-new');
            void this.working.offsetWidth;
            this.working.setAttribute('data-np-new', '');
          }
        }
        this.composer.setAttribute('data-working', '');
        this.renderDraft(false);
        this.setSub(step.chat, step.sub ?? step.step);
        void this.animateAvatar();
        this.follow();
        return;
      case 'reply':
        if (busy) this.step.textContent = idleWords[this.idle++ % idleWords.length];
        else {
          this.working.hidden = true;
          this.composer.removeAttribute('data-working');
        }
        this.renderDraft(false);
        this.append('assistant', step.text, step.choices, step.artifact);
        this.setSub(step.chat, step.sub ?? step.text);
        await this.wait(400);
        return;
      case 'choose':
        await this.choose(step.index);
        return;
      case 'sub':
        this.setSub(step.chat, step.text);
        return;
      case 'pause':
        await this.wait(step.ms);
        return;
    }
  }

  private open(item: HTMLElement) {
    if (!this.chats[item.dataset.npChat ?? ''] || item.getAttribute('aria-current')) return;
    this.root.querySelectorAll<HTMLElement>('[data-np-chat]').forEach((other) => {
      if (other === item) other.setAttribute('aria-current', 'page');
      else other.removeAttribute('aria-current');
    });
    this.pending = item;
    if (this.running) this.wake?.();
    else void this.start();
  }

  private switchTo(item: HTMLElement) {
    this.pending = null;
    const chat = this.chats[item.dataset.npChat ?? ''];
    if (!chat) return;
    const src = item.querySelector<HTMLImageElement>('.av-image')?.src;
    const shell = this.root.querySelector<HTMLElement>('.app-shell');
    if (chat.tone) shell?.setAttribute('data-tone', chat.tone);
    else shell?.removeAttribute('data-tone');
    const pill = this.root.querySelector<HTMLElement>('.chat-pill');
    const name = pill?.querySelector('.chat-pill-name');
    if (name) name.textContent = chat.name;
    const pillImage = pill?.querySelector<HTMLImageElement>('.av-image');
    if (pillImage && src) pillImage.src = src;
    this.composer.dataset.placeholder = chat.placeholder;
    this.composer.dataset.workingPlaceholder = chat.workingPlaceholder;
    this.look = { paper: chat.paper, src };
    this.script = chat.script;
    this.reset();
  }

  private reset() {
    this.root.classList.remove('np-restarting');
    this.cursor?.removeAttribute('data-on');
    this.cursor?.removeAttribute('data-press');
    this.paper?.destroy();
    this.paper = null;
    this.messages.innerHTML = this.initial.messages;
    this.working = this.root.querySelector('[data-np-working]')!;
    this.step = this.root.querySelector('[data-np-step]')!;
    if (this.look) {
      this.working.dataset.npPaper = this.look.paper;
      const image = this.working.querySelector<HTMLImageElement>('.av-image');
      if (image && this.look.src) image.src = this.look.src;
    }
    this.initial.subs.forEach((text, el) => (el.textContent = text));
    this.composer.removeAttribute('data-working');
    this.draft = '';
    this.renderDraft(false);
    this.scroll.scrollTo({ top: 0 });
  }

  async start() {
    this.running = true;
    this.instant = reducedMotion();
    for (;;) {
      try {
        if (this.pending) this.switchTo(this.pending);
        await this.play();
        break;
      } catch (error) {
        if (error !== switching) throw error;
      }
    }
    this.running = false;
  }

  private async play() {
    if (this.instant) {
      for (const [index, step] of this.script.steps.entries())
        await this.run(step, stillWorking(this.script.steps, index));
      return;
    }
    do {
      await this.wait(500);
      for (const [index, step] of this.script.steps.entries())
        await this.run(step, stillWorking(this.script.steps, index));
      if (!this.script.loop) return;
      await this.wait(this.script.restartAfter ?? 4000);
      this.root.classList.add('np-restarting');
      await this.wait(350);
      this.reset();
      this.root.classList.remove('np-restarting');
    } while (this.script.loop);
  }
}

export function startPlayers() {
  document.querySelectorAll<HTMLElement>('[data-np-player]').forEach((root) => {
    if (root.dataset.npStarted) return;
    root.dataset.npStarted = '';
    void new Player(root).start();
  });
}
