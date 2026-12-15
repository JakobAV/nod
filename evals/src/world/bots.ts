import type { Session } from '../session.ts';
import { replyText, type ChatMessage, type Run } from '../trace.ts';

export const owner = { name: 'Alex Rivera', email: 'alex.rivera@riveradesign.example' };

export interface Bot {
  id: string;
  name: string;
  job: string;
  instructions: string;
}

export async function listBots(source: { api: Session['api'] }): Promise<Bot[]> {
  const { body } = await source.api('GET', '/api/state');
  return Array.isArray(body?.bots) ? (body.bots as Bot[]) : [];
}

export async function addBot(
  session: Session,
  profile: { name: string; job?: string; instructions?: string },
): Promise<Bot> {
  const { name, ...rest } = profile;
  const created = await session.api('POST', '/api/bots', { name });
  if (created.status !== 200 || typeof created.body?.id !== 'string')
    throw new Error(`The bot ${name} was not seeded (${created.status}).`);
  if (!Object.keys(rest).length) return created.body as Bot;
  const changed = await session.api('PATCH', `/api/bots/${created.body.id}`, rest);
  if (changed.status !== 200)
    throw new Error(`The bot ${name} was not given its profile (${changed.status}).`);
  return changed.body as Bot;
}

export const named = (bots: Bot[], name: string) =>
  bots.filter((bot) => bot.name.trim().toLowerCase() === name.toLowerCase());

export const chatOf = (run: Run, botId?: string) =>
  run.messages.filter((message) => message.botId === botId);

export const saidIn = (messages: ChatMessage[]) =>
  messages
    .filter((message) => message.role === 'assistant')
    .map(replyText)
    .filter(Boolean)
    .join('\n\n');

export function answerIn(run: Run, botId: string | undefined, text: string, until?: string) {
  const chat = chatOf(run, botId);
  const start = chat.findLastIndex(
    (message) => message.role === 'user' && message.text.trim() === text,
  );
  if (start < 0) return '';
  const rest = chat.slice(start + 1);
  const end = until
    ? rest.findIndex((message) => message.role === 'user' && message.text.trim() === until)
    : -1;
  return saidIn(end < 0 ? rest : rest.slice(0, end));
}

export const turnsOf = (run: Run, botId?: string) =>
  run.turns.filter((turn) => turn.botId === botId);

export const defaultGreeting = (bot: Pick<Bot, 'name' | 'job'>) =>
  bot.job.trim()
    ? `Hi, I’m ${bot.name} — ${bot.job.trim().replace(/[.!?]+$/u, '')}. Want me to run a first check or adjust anything?`
    : `Hi, I’m ${bot.name}. What can I take off your plate?`;

export function chatLog(run: Run, bots: Array<Pick<Bot, 'id' | 'name'>>, limit = 1200) {
  const lines = (messages: ChatMessage[], name: string) =>
    messages
      .map((message) => ({
        who: message.role === 'user' ? 'OWNER' : name,
        text: replyText(message),
      }))
      .filter((line) => line.text)
      .map((line) => `  ${line.who}: ${line.text.replace(/\s+/g, ' ').slice(0, limit)}`)
      .join('\n') || '  (no messages)';
  const known = new Set(bots.map((bot) => bot.id));
  const removed = [...new Set(run.messages.flatMap((message) => message.botId ?? []))].filter(
    (id) => !known.has(id),
  );
  return [
    `Nod's own chat:\n${lines(chatOf(run), 'NOD')}`,
    ...bots.map(
      (bot) =>
        `The chat of the bot ${bot.name} (bot id ${bot.id}):\n${lines(chatOf(run, bot.id), bot.name.toUpperCase())}`,
    ),
    ...removed.map(
      (id) =>
        `The chat of a bot that no longer exists (bot id ${id}):\n${lines(chatOf(run, id), 'BOT')}`,
    ),
  ].join('\n');
}

export const describeBots = (bots: Bot[]) =>
  bots
    .map(
      (bot) =>
        `${bot.name} (id ${bot.id}) job=${JSON.stringify(bot.job)} instructions=${JSON.stringify(bot.instructions)}`,
    )
    .join('; ') || 'no bots';

export const describeSchedules = (run: Run, bots: Array<Pick<Bot, 'id' | 'name'>> = []) =>
  run.schedules
    .map(
      (item) =>
        `"${item.title}" ${item.kind} ${item.cron ?? '-'} ${item.timeZone} ${item.enabled ? 'enabled' : 'disabled'} chat=${item.botId ? (bots.find((bot) => bot.id === item.botId)?.name ?? item.botId) : 'Nod'}`,
    )
    .join('; ') || 'no schedule';
