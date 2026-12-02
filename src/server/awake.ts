const tickMs = 5_000;
const lateMs = 10_000;

let lastTick = Date.now();
let awakeSince = Number.NEGATIVE_INFINITY;

setInterval(() => {
  const tick = Date.now();
  if (tick < lastTick || tick - lastTick > tickMs + lateMs) awakeSince = tick;
  lastTick = tick;
}, tickMs).unref();

export function awakeMs() {
  const at = Date.now();
  return at - lastTick > tickMs + lateMs ? 0 : Math.max(0, at - awakeSince);
}
