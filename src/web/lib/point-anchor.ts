export function pointAnchor(element: HTMLElement, point: { x: number; y: number }) {
  const start = element.getBoundingClientRect();
  const offset = { x: point.x - start.left, y: point.y - start.top };
  return {
    contextElement: element,
    getBoundingClientRect() {
      const box = element.getBoundingClientRect();
      const x = box.left + offset.x;
      const y = box.top + offset.y;
      return { x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 };
    },
  };
}
