export function threadIdentity(value: string): string {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new Error('Invalid thread identifier.');
  return value;
}

export const firstBotUser = 60_000;

export const isBotUser = (uid: number) =>
  Number.isInteger(uid) && uid >= firstBotUser && uid <= 1_000_000_000;

export function botIdentity(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value))
    throw new Error('Invalid bot identifier.');
  return value;
}
