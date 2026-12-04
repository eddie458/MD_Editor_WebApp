// Setup page: confirm that the web server applies .htaccess, so private folders stay private.
// A request for a file inside tools/ must be refused; if it loads, the rules are not active.
const row = document.getElementById('htaccess-check');
if (row) {
  row.hidden = false;
  const icon = row.querySelector('.check-icon');
  const detail = row.querySelector('.check-detail');
  const fix = row.querySelector('.check-fix');
  const show = (status, text) => {
    row.className = `check check-${status}`;
    icon.textContent = status === 'ok' ? '✓' : '!';
    detail.textContent = text;
    fix.hidden = status === 'ok';
  };
  try {
    const res = await fetch('tools/package.json', { cache: 'no-store', credentials: 'omit' });
    if (res.status === 403 || res.status === 404) {
      show('ok', 'The app, tools and data folders cannot be opened from the web.');
    } else {
      show('warn', `A private file answered with status ${res.status}.`);
    }
  } catch {
    show('warn', 'The check could not run.');
  }
}
