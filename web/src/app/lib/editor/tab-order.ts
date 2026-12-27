interface Box {
  left: number;
  right: number;
}

/**
 * Where the tab at `from` goes for a pointer at `x`. It passes a neighbour once the pointer is over the neighbour's far
 * half, and only where the moved tab will lie under the pointer: else two tabs of different widths would swap to and fro.
 */
export function tabPlace(boxes: readonly Box[], from: number, x: number): number {
  const width = boxes[from].right - boxes[from].left;
  const middle = (b: Box) => (b.left + b.right) / 2;
  let to = from;
  while (to + 1 < boxes.length && x > Math.max(middle(boxes[to + 1]), boxes[to + 1].right - width)) to++;
  while (to > 0 && x < Math.min(middle(boxes[to - 1]), boxes[to - 1].left + width)) to--;
  return to;
}
