// Compare the available viewport with the regular header and useful page content.
export function enableNavigationLayout() {
  const header = document.querySelector('.site-header');
  const main = document.querySelector('main');
  if (!header || !main) return;

  const page = location.pathname.split('/').pop() || 'index.html';
  let frame = 0;
  const height = (element) => element?.getBoundingClientRect().height || 0;

  function regularHeader() {
    const copy = header.cloneNode(true);
    copy.classList.remove('is-height-compact');
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
      position: 'fixed', top: '0', left: '-10000px', width: '100%', visibility: 'hidden',
    });
    document.body.append(copy);
    const inner = copy.querySelector('.site-header__inner');
    const result = { height: height(copy), fits: inner.scrollWidth <= inner.clientWidth + 1 };
    copy.remove();
    return result;
  }

  function contentHeight() {
    const top = main.getBoundingClientRect().top;
    if (page === 'party.html') {
      const roster = main.querySelector('[data-live-roster]:not([hidden])');
      const stream = main.querySelector('[data-live-scroll]:not([hidden])');
      const rows = [...(stream?.querySelectorAll('.party-live__message') || [])]
        .filter((row) => row.getClientRects().length).slice(0, 5);
      if (roster && stream && rows.length) {
        const expanded = roster.querySelector('.party-roster__toggle')?.getAttribute('aria-expanded') === 'true';
        const firstCard = expanded ? roster.querySelector('[data-live-players] > li') : null;
        const filter = main.querySelector('.party-live__filter');
        const borders = parseFloat(getComputedStyle(stream).borderTopWidth) + parseFloat(getComputedStyle(stream).borderBottomWidth);
        return height(roster.querySelector('.party-roster__heading')) + height(firstCard) +
          (expanded ? (matchMedia('(pointer: coarse)').matches ? 44 : 32) : 0) +
          height(filter) + borders + rows.reduce((sum, row) => sum + height(row), 0) + (expanded ? 24 : 12);
      }
    }
    const selectors = {
      'developments.html': '.tool-choice:nth-child(3)',
      'calculator.html': '.party-table tbody tr:nth-child(3)',
      'timeouts.html': '.timeout-row:nth-child(2)',
    };
    let target = selectors[page] ? main.querySelector(selectors[page]) : null;
    if (page === 'freeze.html') target = [...main.querySelectorAll('.party-freeze-group')].at(-1);
    if (!target?.getClientRects().length) target = main.querySelector('h1');
    return target?.getClientRects().length ? Math.max(0, target.getBoundingClientRect().bottom - top) : 0;
  }

  function update() {
    frame = 0;
    // The full link row is already hidden at the narrow-width breakpoint.
    const narrow = matchMedia('(max-width: 680px)').matches;
    const normal = narrow ? null : regularHeader();
    const compact = !narrow && (!normal.fits || innerHeight < Math.ceil(normal.height + contentHeight() + 12));
    if (header.classList.contains('is-height-compact') === compact) return;
    header.classList.toggle('is-height-compact', compact);
    window.dispatchEvent(new Event('navigation-layout-change'));
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  window.addEventListener('resize', schedule);
  window.addEventListener('load', schedule);
  document.fonts?.ready.then(schedule);
  new ResizeObserver(schedule).observe(main);
  new MutationObserver(schedule).observe(main, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'aria-expanded'],
  });
  schedule();
}
