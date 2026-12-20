import { $, esc, hooks, prefs } from '../app';
/* The account row at the foot of the rail, and the Linux platform marker. */

function renderAccountRow() {
  const rail = document.querySelector('.rail');
  if (!rail) return;
  let row = $('railAccount');
  if (!row) {
    row = document.createElement('button');
    row.type = 'button';
    row.id = 'railAccount';
    row.className = 'rail-account';
    row.addEventListener('click', () => $('settingsBtn').click());
    rail.append(row);
  }
  const name = String(prefs.displayName || '').trim() || 'You';
  const ini = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const html = `<span class="acct-ini">${esc(ini)}</span><span class="acct-text"><span class="acct-name">${esc(name)}</span><span class="acct-plan">Loop</span></span>`;
  if (row.innerHTML !== html) row.innerHTML = html;
}

hooks.boot.push(() => {
  renderAccountRow();
});
hooks.view.push(renderAccountRow);

/* Platform marker for the Linux-only polish in claude.css (WebKitGTK draws its own wide scrollbars and lets the window chrome be selected). */
if (/linux/i.test(navigator.userAgent) && !/android/i.test(navigator.userAgent)) document.documentElement.dataset.os = 'linux';
