/** Coordinate scroll locking and native/non-native dialog handoffs. */
let lockCount = 0;
let previousOverflow = '';
export function lockModalScroll(): () => void {
  if (lockCount++ === 0) previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (--lockCount === 0) document.body.style.overflow = previousOverflow;
  };
}

const sheets: HTMLElement[] = [];
const priorInert = new Map<HTMLElement, boolean>();
function refreshInert() {
  priorInert.forEach((had, node) => node.toggleAttribute('inert', had));
  priorInert.clear();
  const top = sheets.at(-1);
  if (!top?.isConnected) return;
  let branch: HTMLElement = top;
  while (branch.parentElement) {
    const parent = branch.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
      priorInert.set(sibling, sibling.hasAttribute('inert'));
      sibling.setAttribute('inert', '');
    }
    if (parent === document.body) break;
    branch = parent;
  }
}
export function registerSheet(root: HTMLElement) {
  sheets.push(root);
  refreshInert();
  return () => {
    const index = sheets.lastIndexOf(root);
    if (index >= 0) sheets.splice(index, 1);
    refreshInert();
  };
}

export function isUsableFocusTarget(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.matches(':disabled') || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  for(let current: HTMLElement|null = element; current; current=current.parentElement) {
    const style = getComputedStyle(current);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (current instanceof HTMLDetailsElement && !current.open && !current.querySelector('summary')?.contains(element)) return false;
  }
  return true;
}
