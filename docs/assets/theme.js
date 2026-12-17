try {
  const savedTheme = localStorage.getItem('ride-theme');
  document.documentElement.dataset.theme = savedTheme === 'light' ? 'light' :
    savedTheme === 'dark' || matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
} catch {
  // The default theme is available when browser storage is disabled.
}
