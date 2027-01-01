export function enablePartySplitter(panel) {
  const bar = panel.querySelector('[data-party-splitter]');
  const roster = panel.querySelector('[data-live-roster]');
  const stream = panel.querySelector('[data-live-scroll]');
  const toggle = roster.querySelector('[aria-controls="party-players"]');
  const handle = bar.querySelector('[role="separator"]');
  let sizes = null;
  let drag = null;
  const minRoster = 64;
  const minStream = 100;

  function availableHeight() {
    const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-height')) || 0;
    const filter = panel.querySelector('.party-live__filter').getBoundingClientRect().height;
    const splitter = matchMedia('(pointer: coarse)').matches ? 44 : 32;
    return Math.max(0, innerHeight - nav - filter - splitter - 24);
  }

  function measure() {
    if (sizes) return { ...sizes };
    const upper = roster.getBoundingClientRect().height;
    const lower = stream.getBoundingClientRect().height;
    return { upper, total: upper + lower };
  }

  function describe() {
    const current = measure();
    const max = current.total - minStream;
    handle.setAttribute('aria-valuemin', String(Math.round(minRoster / current.total * 100)));
    handle.setAttribute('aria-valuemax', String(Math.round(max / current.total * 100)));
    handle.setAttribute('aria-valuenow', String(Math.round(current.upper / current.total * 100)));
    handle.setAttribute('aria-valuetext', `${Math.round(current.upper)} пикселей`);
  }

  function resize(upper, total) {
    total = Math.min(total, availableHeight());
    if (total < minRoster + minStream) return;
    upper = Math.max(minRoster, Math.min(total - minStream, upper));
    const atEnd = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 28;
    sizes = { upper, total };
    panel.style.setProperty('--roster-height', `${upper}px`);
    panel.style.setProperty('--stream-height', `${total - upper}px`);
    panel.classList.add('party-panel--sized');
    if (atEnd) stream.scrollTop = stream.scrollHeight;
    describe();
  }

  function reset() {
    sizes = null;
    panel.classList.remove('party-panel--sized');
    panel.style.removeProperty('--roster-height');
    panel.style.removeProperty('--stream-height');
    if (!bar.hidden) describe();
  }

  function sync() {
    const current = measure();
    const available = !roster.hidden && !stream.hidden && toggle.getAttribute('aria-expanded') === 'true' &&
      availableHeight() >= minRoster + minStream && current.upper >= minRoster &&
      current.total - current.upper >= minStream;
    bar.hidden = !available;
    if (!available && drag) finish(true);
    if (available) describe();
  }

  function finish(cancel) {
    if (!drag) return;
    const previous = drag;
    drag = null;
    bar.classList.remove('party-splitter--dragging');
    if (cancel && previous.started) {
      if (previous.saved) resize(previous.saved.upper, previous.saved.total);
      else reset();
    }
    if (handle.hasPointerCapture(previous.id)) handle.releasePointerCapture(previous.id);
  }

  handle.addEventListener('pointerdown', (event) => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, y: event.clientY, initial: measure(), saved: sizes && { ...sizes }, started: false };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const delta = event.clientY - drag.y;
    if (!drag.started && Math.abs(delta) < 6) return;
    drag.started = true;
    bar.classList.add('party-splitter--dragging');
    resize(drag.initial.upper + delta, drag.initial.total);
  });
  handle.addEventListener('pointerup', (event) => { if (drag?.id === event.pointerId) finish(false); });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    handle.addEventListener(type, (event) => { if (drag?.id === event.pointerId) finish(true); });
  }
  handle.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag) { finish(true); event.preventDefault(); return; }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = measure();
    const step = event.shiftKey ? 48 : 16;
    resize(event.key === 'Home' ? minRoster : event.key === 'End' ? current.total - minStream :
      current.upper + (event.key === 'ArrowDown' ? step : -step), current.total);
  });
  for (const button of bar.querySelectorAll('[data-split-step]')) {
    button.addEventListener('click', () => {
      const current = measure();
      resize(current.upper + Number(button.dataset.splitStep) * 32, current.total);
    });
  }
  bar.querySelector('[data-split-reset]').addEventListener('click', reset);
  const observer = new MutationObserver(sync);
  observer.observe(roster, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(stream, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(toggle, { attributes: true, attributeFilter: ['aria-expanded'] });
  window.addEventListener('resize', sync);
  window.addEventListener('resize-layout-lab', sync);
  sync();
}
