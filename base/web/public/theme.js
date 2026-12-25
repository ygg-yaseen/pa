// Runs before the page is drawn, so dark mode does not flash white. main.js takes over from here.
{
  const t = localStorage.getItem('theme');
  const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
