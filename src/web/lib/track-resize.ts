import type { PointerEvent as ReactPointerEvent } from 'react';

export function trackResize(
  start: ReactPointerEvent<HTMLElement>,
  move: (event: PointerEvent) => void,
  finish: () => void,
) {
  const { currentTarget: handle, pointerId } = start;
  handle.setPointerCapture(pointerId);
  const follow = (event: PointerEvent) => {
    if (event.pointerId === pointerId) move(event);
  };
  const stop = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    handle.removeEventListener('pointermove', follow);
    handle.removeEventListener('pointerup', stop);
    handle.removeEventListener('pointercancel', stop);
    handle.removeEventListener('lostpointercapture', stop);
    finish();
  };
  handle.addEventListener('pointermove', follow);
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
  handle.addEventListener('lostpointercapture', stop);
}
