const appearance = localStorage.getItem('campus-theme');
document.documentElement.dataset.theme =
  appearance ||
  (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
