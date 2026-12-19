(() => {
  const page = document.documentElement;
  const icon = document.getElementById('site-icon');
  const iconSources = { dark: icon.getAttribute('href'), light: icon.dataset.lightHref };
  const storageKey = 'ride-theme';

  function applyTheme(theme) {
    page.dataset.theme = theme;
    if (icon.getAttribute('href') !== iconSources[theme]) icon.setAttribute('href', iconSources[theme]);
  }

  let initialTheme = 'dark';
  try {
    if (localStorage.getItem(storageKey) === 'light') initialTheme = 'light';
  } catch { /* Use the default theme when browser storage is unavailable. */ }
  applyTheme(initialTheme);

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme');
    if (!button) return;

    function updateButton() {
      const dark = page.dataset.theme === 'dark';
      button.title = dark ? '切換為淺色模式' : '切換為深色模式';
      button.setAttribute('aria-label', button.title);
      button.firstElementChild.textContent = dark ? '☀' : '☾';
    }

    updateButton();
    button.addEventListener('click', () => {
      const theme = page.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(theme);
      try { localStorage.setItem(storageKey, theme); } catch { /* Keep the theme active for this page. */ }
      updateButton();
    });
  }, { once: true });
})();
