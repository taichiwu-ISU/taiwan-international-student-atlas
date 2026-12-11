(() => {
  'use strict';

  const footer = document.querySelector('.view-count');
  if (!footer) return;

  async function recordView() {
    try {
      const response = await fetch('https://pages-traffic-counter.familywu0419.chatgpt.site/views', {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok) return;
      const { total } = await response.json();
      if (!Number.isSafeInteger(total) || total < 1) return;

      footer.querySelector('p').textContent =
        '總瀏覽次數 · ' + new Intl.NumberFormat('zh-TW').format(total) + ' 次';
      footer.hidden = false;
    } catch {
      // The website remains usable if the counter service is unavailable.
    }
  }

  if (document.prerendering) {
    document.addEventListener('prerenderingchange', recordView, { once: true });
  } else {
    recordView();
  }
})();
