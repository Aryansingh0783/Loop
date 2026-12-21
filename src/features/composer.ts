import { late } from '../late';
import { $, ICONS, active, agent, attachmentPills, attachmentPrompt, attachmentsOf, autoGrow, deliverPending, esc, launch, openMenu, pasteImagePaths, prefs, prepareToSend, pushHistory, renderImageAttachControl, restartSession, sendText, toast } from '../app';
/* ------------------------------------------------------------- composer */

export function renderContext() {
  const s = active();
  const box = $('composerContext');
  const files = s && Array.isArray(s.context) ? s.context : [];
  const images = attachmentsOf(s);
  renderImageAttachControl(s);
  if (!s || (!files.length && !images.length)) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const filePills = files
    .map(
      (p, i) => `<span class="context-pill" title="${esc(p)}"><span>@${esc(p)}</span>
      <button data-ctx="${i}" aria-label="Remove ${esc(p)}">${ICONS.close}</button></span>`
    )
    .join('');
  box.innerHTML = filePills + attachmentPills(s);
  box.querySelectorAll('[data-ctx]').forEach((b) =>
    b.addEventListener('click', () => {
      s.context.splice(Number(b.dataset.ctx), 1);
      renderContext();
    })
  );
  box.querySelectorAll('[data-image-ref]').forEach((b) =>
    b.addEventListener('click', () => {
      s.imageRefs.splice(Number(b.dataset.imageRef), 1);
      renderContext();
    })
  );
}

/** Set by Ctrl+Enter or the Queue button: the next send waits its turn instead of going out now. */
export let queueNext = false;

export async function sendComposer() {
  const el = $('ptyInput');
  const s = active();
  const wantQueue = queueNext;
  queueNext = false;
  if (!s) return;
  const v = el.value;
  const files = Array.isArray(s.context) ? s.context : [];
  const images = attachmentsOf(s);
  if (!v.trim() && !files.length && !images.length) return;
  // A tab restored from last time: typing into it resumes the conversation and sends the
  // message once the CLI is ready, instead of refusing with "not running".
  if (s.status === 'parked' && v.trim() && !files.length && !images.length) {
    pushHistory(v);
    s.pendingPrompt = v.trim();
    s.draft = '';
    el.value = '';
    autoGrow(el);
    await launch(s);
    deliverPending(s);
    return;
  }
  if (s.status !== 'running') {
    toast('This session is not running.', 'error', () => restartSession(s));
    return;
  }
  // Only when you ask for it (Ctrl+Enter or the Queue button): the message waits its turn above the box.
  // A plain Enter always sends now, the way the CLI's own prompt would take it.
  if (wantQueue && v.trim() && !files.length && !images.length && typeof late.MessageQueue !== 'undefined' && late.MessageQueue.busy(s)) {
    late.MessageQueue.add(s, v);
    s.draft = '';
    el.value = '';
    autoGrow(el);
    return;
  }
  const fileRefs = files.map((p) => `@${p}`).join(' ');
  // Local paths in the form this CLI reads; ezCLI never uploads the files.
  const media = attachmentPrompt(s, agent(s.agentId));
  const ask = v.trim() || (images.length ? 'Look at the attached media.' : '');
  const text = [fileRefs, ...media.lines, ask].filter(Boolean).join('\n').trim();
  if (!(await prepareToSend(s))) return;
  pushHistory(v);
  // Clear first so a second Enter during the paste can't send twice.
  s.context = [];
  s.imageRefs = [];
  s.draft = '';
  el.value = '';
  histPos = -1;
  autoGrow(el);
  renderContext();
  await pasteImagePaths(s, media.pastes);
  const outgoing = typeof late.WebSearch !== 'undefined' ? await late.WebSearch.augment(s, text) : text;
  await sendText(s, outgoing, outgoing === text ? undefined : text);
}

/** Send one plain message the way the composer does (used by the message queue). */
export async function sendPlain(s, text) {
  if (!(await prepareToSend(s))) return false;
  pushHistory(text);
  const outgoing = typeof late.WebSearch !== 'undefined' ? await late.WebSearch.augment(s, text) : text;
  return sendText(s, outgoing, outgoing === text ? undefined : text);
}

export let histPos = -1;
export function walkHistory(el, dir) {
  if (!prefs.history.length) return false;
  const next = histPos + dir;
  if (next < -1 || next >= prefs.history.length) return false;
  histPos = next;
  el.value = histPos === -1 ? '' : prefs.history[histPos];
  autoGrow(el);
  el.setSelectionRange(el.value.length, el.value.length);
  return true;
}

export function historyMenu(anchor) {
  openMenu(anchor, {
    title: 'Prompt history',
    search: 'Search history',
    empty: 'No prompts sent yet.',
    items: prefs.history.map((h) => ({
      label: h.replace(/\s+/g, ' ').slice(0, 120),
      run: () => {
        $('ptyInput').value = h;
        autoGrow($('ptyInput'));
        $('ptyInput').focus();
      }
    }))
  });
}

/** Lets a feature module wrap or replace `queueNext` (ES imports are read-only). */
export function __set_queueNext(value) {
  queueNext = value;
  return value;
}

/** Lets a feature module wrap or replace `sendComposer` (ES imports are read-only). */
export function __set_sendComposer(value) {
  // @ts-expect-error A function declaration can be reassigned at run time; this is how a feature wraps a core function.
  sendComposer = value;
  return value;
}

/** Lets a feature module wrap or replace `histPos` (ES imports are read-only). */
export function __set_histPos(value) {
  histPos = value;
  return value;
}
