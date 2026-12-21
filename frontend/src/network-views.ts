import { networkToolFromHash, networkTools } from './network-tools';

// Keep the detectors mounted. Navigating away must never discard measurements
// or launch a new request. The outer workbench owns history in embedded mode.
function showView(hash: string) {
  const tool = networkToolFromHash(hash);
  document.body.dataset.networkView = tool;
  for (const panel of document.querySelectorAll<HTMLElement>('[data-detector]')) {
    panel.hidden = panel.dataset.detector !== tool;
  }
  document.querySelectorAll<HTMLAnchorElement>('.network-section-links a').forEach(link => {
    if (link.hash === '#' + tool) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  document.title = networkTools.find(item => item.id === tool)!.label + ' · Rose in my wake';
}
showView(location.hash);
window.addEventListener('network-view', event => {
  const detail = (event as CustomEvent).detail;
  if (typeof detail === 'string') showView(detail);
});
window.addEventListener('hashchange', () => {
  if (window.parent !== window || (location.hash && !networkTools.some(tool => '#' + tool.id === location.hash))) return;
  showView(location.hash);
  window.scrollTo(0, 0);
});
document.addEventListener('click', event => {
  const link = (event.target as Element)?.closest<HTMLAnchorElement>('a[href^="#"]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (networkTools.some(tool => '#' + tool.id === link.hash)) {
    if (window.parent !== window) {
      event.preventDefault();
      window.parent.dispatchEvent(new CustomEvent('network-section', { detail: link.hash.slice(1) }));
    }
    return;
  }
  // Do not add an extra iframe history entry when jumping to evidence.
  const target = document.getElementById(link.hash.slice(1));
  if (!target) return;
  event.preventDefault();
  if (target instanceof HTMLDetailsElement) target.open = true;
  const focus = target.querySelector('summary') || target;
  if (!focus.hasAttribute('tabindex')) focus.tabIndex = -1;
  focus.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
});
