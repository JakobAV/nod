const KEY = 'nod.avatar.finish';
const listeners = new Set();
let current = 'paper';
try {
  if (window.localStorage.getItem(KEY) === 'flat') current = 'flat';
} catch {}

export const FINISHES = [
  { id: 'paper', label: 'Paper' },
  { id: 'flat', label: 'Flat' },
];

export const finish = () => current;

export function onFinish(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function show(next) {
  if ((next !== 'flat' && next !== 'paper') || next === current) return;
  current = next;
  for (const listener of listeners) listener(current);
}

export function setFinish(next) {
  show(next);
  try {
    window.localStorage.setItem(KEY, current);
  } catch {}
}

window.addEventListener('storage', (event) => event.key === KEY && show(event.newValue));
