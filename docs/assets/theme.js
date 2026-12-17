try {
  if (localStorage.getItem('ride-theme') === 'light') {
    document.documentElement.dataset.theme = 'light';
  }
} catch {
  // Use the default dark theme when browser storage is disabled.
}
