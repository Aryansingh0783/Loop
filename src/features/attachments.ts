import { $, ICONS, T, active, addSpace, agent, basename, copy, esc, imageTransport, invoke, listen, renderContext, state, toast } from '../app';
/* ---------------------------------------------------------- attachments
 *
 * ezCLI never uploads media. It hands each CLI a local file the way that CLI
 * really reads pictures, chosen by the agent's declared image transport:
 *   interactive_at_reference  an @path mention (OpenCode, Gemini). Both read
 *                             inside the project only, so files from elsewhere
 *                             are copied into a git-ignored .ezcli-attachments
 *                             folder in the session folder first.
 *   clipboard_only,           Claude Code and Codex attach an image path that
 *   initial_flag              arrives as a bracketed paste. Without bracketed
 *                             paste the quoted path goes in the prompt instead.
 *   initial_positional        `ollama run` loads image paths in the prompt
 *                             (multimodal models only).
 * Only Gemini reads video. For every other agent a video becomes a few still
 * frames sampled with the user's own ffmpeg. */

const IMAGE_FILE_EXTENSIONS = ['avif', 'bmp', 'gif', 'heic', 'heif', 'jpeg', 'jpg', 'png', 'tif', 'tiff', 'webp'];
const VIDEO_FILE_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'wmv', 'mpeg', 'mpg', '3gp'];
const extRe = (list) => new RegExp(`\\.(${list.join('|')})$`, 'i');
const isImageFile = (path) => extRe(IMAGE_FILE_EXTENSIONS).test(String(path));
const isVideoFile = (path) => extRe(VIDEO_FILE_EXTENSIONS).test(String(path));
const NATIVE_VIDEO_TRANSPORT_AGENTS = new Set(['gemini']);
const VIDEO_FRAME_COUNT = 6;
const FFMPEG_INSTALL = 'winget install Gyan.FFmpeg';

function attachTransport(a) {
  const t = imageTransport(a);
  return t === 'none' ? null : t;
}

/** Older code stored bare path strings; normalise to attachment objects. */
export function attachmentsOf(s) {
  if (!s) return [];
  if (!Array.isArray(s.imageRefs)) s.imageRefs = [];
  s.imageRefs = s.imageRefs.map((x) => (typeof x === 'string' ? { kind: 'image', path: x } : x)).filter((x) => x && x.path);
  return s.imageRefs;
}

const isInside = (p, base) => {
  const norm = (x) => String(x).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return Boolean(base) && norm(p).startsWith(norm(base) + '/');
};

export function renderImageAttachControl(s = active()) {
  const button = $('btnAttachImage');
  if (!button) return;
  const a = s && agent(s.agentId);
  const transport = attachTransport(a);
  button.dataset.imageTransport = transport || 'none';
  const usable = Boolean(s && a && transport);
  button.hidden = !usable;
  button.disabled = !usable;
  if (!usable) return;
  const video = NATIVE_VIDEO_TRANSPORT_AGENTS.has(a.id) ? 'videos' : 'videos (as sampled frames)';
  const copy = `Attach images or ${video} for ${a.label}. You can also paste a screenshot or drop files here.`;
  button.title = copy;
  button.setAttribute('aria-label', copy);
}

/** A file path the target CLI can read for an @mention: inside the session
 *  folder and free of spaces. Anything else is copied in first. */
async function workspaceCopy(s, path) {
  if (isInside(path, s.cwd) && !/\s/.test(relativeTo(path, s.cwd))) return path;
  return invoke('stage_attachment', { path, workspace: s.cwd });
}

export async function addAttachments(paths, s = active()) {
  const a = s && agent(s.agentId);
  if (!s || !a) return toast('Open a session first, then attach files to it.');
  const transport = attachTransport(a);
  const media = paths.filter((p) => isImageFile(p) || isVideoFile(p));
  const others = paths.filter((p) => !media.includes(p));
  others.forEach((p) => addToChat(p));
  if (!media.length) return;
  if (!transport) {
    toast(`${a.label} cannot read images or video through its CLI, so nothing was attached.`, 'error');
    return;
  }
  const atRef = transport === 'interactive_at_reference';
  const list = attachmentsOf(s);
  let added = 0;
  for (const original of media) {
    try {
      if (isImageFile(original)) {
        const path = atRef ? await workspaceCopy(s, original) : original;
        if (!list.some((x) => x.path === path)) list.push({ kind: 'image', path });
        added++;
      } else if (NATIVE_VIDEO_TRANSPORT_AGENTS.has(a.id)) {
        const path = await workspaceCopy(s, original);
        if (!list.some((x) => x.path === path)) list.push({ kind: 'video', path, name: basename(original) });
        added++;
      } else {
        toast(`Sampling ${VIDEO_FRAME_COUNT} frames from ${basename(original)}…`);
        const got = await invoke('extract_video_frames', {
          path: original,
          count: VIDEO_FRAME_COUNT,
          workspace: atRef ? s.cwd : null
        });
        list.push({ kind: 'video', path: original, name: basename(original), duration: got.duration, frames: got.frames });
        added++;
      }
    } catch (err) {
      if (String(err).includes('FFMPEG_MISSING')) {
        toast(`Videos need ffmpeg to sample frames for ${a.label}. Install it with: ${FFMPEG_INSTALL}, then try again. Click to copy.`, 'error', () => copy(FFMPEG_INSTALL));
      } else {
        toast(`Couldn’t attach ${basename(original)}: ${String(err)}`, 'error');
      }
    }
  }
  if (s.id === state.activeId) {
    renderContext();
    $('ptyInput').focus();
  }
  if (added) toast(`Attached ${added} file${added === 1 ? '' : 's'} for ${a.label}. They stay on this PC; the CLI reads them locally.`, 'ok');
}

export async function chooseImageReferences() {
  const s = active();
  const a = s && agent(s.agentId);
  if (!s || !a) return toast('Open a session first, then attach files to it.');
  if (!attachTransport(a)) {
    toast(`${a.label} cannot read images or video through its CLI.`, 'error');
    return;
  }
  let chosen;
  const options = {
    multiple: true,
    defaultPath: s.cwd || state.homeCwd,
    filters: [
      { name: 'Images and videos', extensions: [...IMAGE_FILE_EXTENSIONS, ...VIDEO_FILE_EXTENSIONS] },
      { name: 'Images', extensions: IMAGE_FILE_EXTENSIONS },
      { name: 'Videos', extensions: VIDEO_FILE_EXTENSIONS }
    ]
  };
  try {
    chosen = T.dialog && T.dialog.open ? await T.dialog.open(options) : await invoke('plugin:dialog|open', { options });
  } catch (err) {
    toast(`Couldn’t open the file picker: ${String(err)}`, 'error');
    return;
  }
  const paths = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  if (paths.length) await addAttachments(paths, s);
}

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Ctrl+V of a screenshot (Win+Shift+S) or a copied image. */
export async function pasteImages(e) {
  const items = [...((e.clipboardData && e.clipboardData.items) || [])].filter(
    (i) => i.kind === 'file' && /^image\//i.test(i.type)
  );
  if (!items.length) return;
  e.preventDefault();
  const s = active();
  const a = s && agent(s.agentId);
  if (!s || !a) return toast('Open a session first, then paste the image.');
  const transport = attachTransport(a);
  if (!transport) return toast(`${a.label} cannot read images through its CLI.`, 'error');
  const list = attachmentsOf(s);
  for (const item of items) {
    const blob = item.getAsFile();
    if (!blob) continue;
    try {
      const path = await invoke('save_pasted_image', {
        data: (await blobToBase64(blob)) as string,
        mime: blob.type,
        workspace: transport === 'interactive_at_reference' ? s.cwd : null
      });
      list.push({ kind: 'image', path, name: 'Pasted image' });
    } catch (err) {
      toast(`Couldn’t paste the image: ${String(err)}`, 'error');
    }
  }
  renderContext();
}

/** Files dropped anywhere on the window go to the active session. Tauri
 *  delivers real paths for native drops, so nothing is read into memory. */
export function wireFileDrop() {
  const composer = $('ptyComposer');
  const off = () => {
    composer.classList.remove('drop-ready');
    $('home').classList.remove('drop-ready');
  };
  listen('tauri://drag-enter', () => (active() ? composer : $('home')).classList.add('drop-ready'));
  listen('tauri://drag-leave', off);
  listen('tauri://drag-drop', async (e) => {
    off();
    const paths = (e.payload && (e.payload as { paths?: string[] }).paths) || [];
    if (!paths.length) return;
    if (active()) return addAttachments(paths);
    // No session open: a dropped folder becomes a project.
    let added = 0;
    for (const p of paths) {
      const isDir = await invoke('list_dir', { path: p }).then(() => true, () => false);
      if (isDir) {
        addSpace(p, { silent: true });
        added++;
      }
    }
    if (added) toast(`Opened ${added === 1 ? 'the folder' : `${added} folders`} as ${added === 1 ? 'a project' : 'projects'}.`, 'ok');
    else toast('Drop a folder here to open it as a project, or open a session first to attach files.');
  });
}

/** The text a CLI receives for one attached file. */
function attachmentRef(transport, s, path) {
  if (transport === 'interactive_at_reference') return `@${relativeTo(path, s.cwd)}`;
  if (transport === 'initial_positional') return path;
  return /\s/.test(path) ? `"${path}"` : path;
}

const fmtSeconds = (t) => `${Number(t).toFixed(1)}s`;

/* Verified live: Claude Code and Codex turn a pasted image path into an
 * "[Image #n]" attachment in their own composer. */
const PASTE_ATTACH_AGENTS = new Set(['claude-code', 'claude-chat', 'codex']);

/** Prompt lines describing the attachments, plus the image paths to paste
 *  first when the CLI attaches pasted image paths itself. */
export function attachmentPrompt(s, a) {
  const transport = attachTransport(a);
  const paste = Boolean(a && PASTE_ATTACH_AGENTS.has(a.id) && s.term && s.term.modes && s.term.modes.bracketedPasteMode);
  const lines = [];
  const pastes = [];
  const ref = (path) => {
    if (!paste) return attachmentRef(transport, s, path);
    pastes.push(path);
    return `[Image #${pastes.length}]`;
  };
  for (const x of attachmentsOf(s)) {
    if (x.kind === 'image') {
      lines.push(`Image: ${ref(x.path)}${paste ? ` (${x.name || basename(x.path)})` : ''}`);
    } else if (!x.frames) {
      lines.push(`Video: ${attachmentRef(transport, s, x.path)}`);
    } else {
      const total = x.duration ? ` (${fmtSeconds(x.duration)} long)` : '';
      lines.push(`Frames sampled from the video "${x.name}"${total}, in order:`);
      for (const f of x.frames) lines.push(`  at ${fmtSeconds(f.at)}: ${ref(f.path)}`);
    }
  }
  return { lines, pastes };
}
export function attachmentPills(s) {
  return attachmentsOf(s)
    .map((x, i) => {
      const name = x.name || basename(x.path);
      const kind = x.kind === 'image' ? 'Image' : x.frames ? `Video · ${x.frames.length} frames` : 'Video';
      const tip = x.frames
        ? `${x.frames.length} still frames sampled locally from ${x.path}`
        : `Local file, read by the CLI on this PC: ${x.path}`;
      return `<span class="context-pill image-context" title="${esc(tip)}"><span class="context-kind">${esc(kind)}</span><span>${esc(name)}</span>
      <button data-image-ref="${i}" aria-label="Remove ${esc(name)}">${ICONS.close}</button></span>`;
    })
    .join('');
}

export function addToChat(absPath) {
  const s = active();
  if (!s) return toast('Open a session first, then add files to it.');
  const rel = relativeTo(absPath, s.cwd);
  if (!s.context.includes(rel)) s.context.push(rel);
  renderContext();
  $('ptyInput').focus();
}

export function relativeTo(p, base) {
  const norm = (x) => String(x).replace(/\\/g, '/').replace(/\/+$/, '');
  const a = norm(p);
  const b = norm(base);
  if (a.toLowerCase().startsWith(b.toLowerCase() + '/')) return a.slice(b.length + 1);
  return a;
}
