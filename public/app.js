const health = document.querySelector('a[href="/api/health"]');
if (health) {
  health.addEventListener('click', async (event) => {
    event.preventDefault();
    const res = await fetch('/api/health');
    const body = await res.json();
    console.info('health', body);
  });
}
