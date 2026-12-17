/**
 * Reports whether an element is removed from the layout: `hidden`, `display: none` inline or from a stylesheet,
 * on the element or any ancestor. Stylesheet `visibility` is deliberately ignored, because the flows hide their own
 * controls with it while they keep working on them.
 */
export function isHiddenElement(element: HTMLElement): boolean {
  if (element.hidden || element.style.display === 'none' || element.style.visibility === 'hidden') return true;

  const view = element.ownerDocument.defaultView;
  if (!view) return false;

  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || node.style.display === 'none' || view.getComputedStyle(node).display === 'none') return true;
  }

  return false;
}

export function injectStyleOnce(id: string, cssText: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = cssText;
  document.head.appendChild(style);
}
