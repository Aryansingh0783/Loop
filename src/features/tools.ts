/** The composer's "Tools" popover: Web, PC control, Thinking, Accurate and Knowledge used to sit in a row of chips under
 * the message box. They now live in one popover behind a single button, so the box is two rows: the message, and a
 * floor with + / mode / Tools on the left and Send on the right.
 *
 * Other features (websearch.ts, knowledge.ts) still create and update their own buttons in the composer row; this file
 * only moves each `.web-btn` it sees into the popover, so their click handlers, labels and hidden states keep working. */
import { $, hooks } from '../app';

const ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9" /><path d="M17 7h3" /><circle cx="15" cy="7" r="2" /><path d="M4 17h3" /><path d="M11 17h9" /><circle cx="9" cy="17" r="2" /></svg>';

/** Buttons that open another menu or panel: the popover closes first so two layers are never stacked. */
const OPENS_OWN_UI = new Set(['btnEffort', 'btnKb']);

let btn: HTMLButtonElement;
let pop: HTMLDivElement;
let list: HTMLDivElement;

const chips = () => Array.from(list.querySelectorAll('.web-btn')) as HTMLElement[];
const shown = () => chips().filter((c) => !c.hidden);
const isOpen = () => !pop.hidden;

function close(returnFocus = false) {
  if (!isOpen()) return;
  pop.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
  if (returnFocus) btn.focus();
}

function place() {
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  // above the button; below it when the box sits at the very top of a short window
  const top = r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(r.bottom + 8, window.innerHeight - h - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${Math.max(8, top)}px`;
}

function open() {
  if (!shown().length) return;
  pop.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  place();
  const first = shown()[0];
  if (first) first.focus();
}

/** Keeps the button's badge (how many tools are on) and its visibility in step with the chips inside. */
function sync() {
  const vis = shown();
  btn.hidden = vis.length === 0;
  if (!vis.length) close();
  const on = vis.filter((c) => c.dataset.mode === 'auto' || c.dataset.mode === 'always').length;
  const badge = btn.querySelector('.tools-count') as HTMLElement;
  badge.textContent = String(on);
  badge.hidden = on === 0;
  btn.title = on ? `Tools: ${on} on` : 'Tools: web, PC control, thinking, knowledge';
  btn.setAttribute('aria-label', btn.title);
  if (isOpen()) place();
}

function adopt(row: Element) {
  let moved = false;
  for (const el of Array.from(row.children)) {
    if (el.classList.contains('web-btn')) {
      list.append(el);
      moved = true;
    }
  }
  if (moved) sync();
}

hooks.boot.push(() => {
  const row = document.querySelector('#ptyComposer .composer-row');
  if (!row || $('ptyTools')) return;

  btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'ptyTools';
  btn.className = 'composer-tools-btn';
  btn.hidden = true;
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = `${ICON}<span>Tools</span><span class="tools-count" hidden>0</span>`;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen()) close();
    else open();
  });
  // after + and the mode picker, before the spacer
  const anchor = row.querySelector('#ptyMode') || row.querySelector('.plus-btn');
  if (anchor) anchor.after(btn);
  else row.prepend(btn);

  pop = document.createElement('div');
  pop.id = 'toolsPop';
  pop.className = 'tools-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'group');
  pop.setAttribute('aria-label', 'Tools');
  pop.innerHTML = '<div class="tools-pop-head">Tools</div><div class="tools-pop-list"></div>';
  list = pop.querySelector('.tools-pop-list') as HTMLDivElement;
  document.body.append(pop);

  // the features add their buttons after boot, and again when the session changes: take each one as it appears
  adopt(row);
  new MutationObserver(() => adopt(row)).observe(row, { childList: true });
  new MutationObserver(sync).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-mode'] });

  pop.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('.web-btn');
    if (t && OPENS_OWN_UI.has(t.id)) close();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!isOpen()) return;
    const t = e.target as Node;
    if (!pop.contains(t) && !btn.contains(t)) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) {
      e.stopPropagation();
      close(true);
    }
  });
  window.addEventListener('resize', () => isOpen() && place());
  sync();
});
