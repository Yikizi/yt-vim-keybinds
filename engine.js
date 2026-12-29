/**
 * Keybinds Engine — vim-style key sequences for userscripts.
 *
 * Usage: loadKeybinds(bindings) where bindings is an array of binding objects.
 *
 * Binding shape:
 *   { keys: "gg", group: "Move", desc: "First item", when: (ctx) => bool, action: (ctx) => { ... } }
 *
 * Key notation follows vim:
 *   "j", "G", "gg", "za", "?", "/"        printable keys, case-sensitive
 *   "<CR>", "<Esc>", "<Space>", "<Tab>"   named keys
 *   "<C-d>", "<S-Tab>"                    modifiers (C = ctrl, S = shift on named keys)
 *
 * Numeric prefixes are supported (10j, 3K, ...) and passed as ctx.count.
 * ctx.repeat is true while a key is held down (use it to skip smooth scrolling).
 * When one binding is a prefix of another ("g" vs "gg"), the engine waits
 * SEQUENCE_TIMEOUT_MS for the next key, like vim's timeoutlen.
 *
 * Sequence handling follows the sibling reddit-vim-keybinds engine.
 * YouTube retains spatial grid navigation and a small shadow-root help/showcmd UI.
 */

const SEQUENCE_TIMEOUT_MS = 1000;
const COUNT_TIMEOUT_MS = 2000;
const MAX_COUNT = 999;

const NAMED_KEYS = {
  Enter: "CR",
  Escape: "Esc",
  " ": "Space",
  Tab: "Tab",
  Backspace: "BS",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Home: "Home",
  End: "End",
};

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph", "Dead"]);

const keyState = {
  bindings: [],
  pending: [],
  count: "",
  timer: null,
  modal: null,
  repeat: false,
};

function loadKeybinds(bindings) {
  keyState.bindings = bindings.map((binding) => ({ ...binding, tokens: parseKeys(binding.keys) }));

  // Window + capture phase so we run before the page's own shortcut handlers.
  window.addEventListener("keydown", onKeydown, true);
}

function onKeydown(e) {
  if (keyState.modal) {
    if (isEventFromUi(e)) return;
    keyState.modal(e);
    return;
  }

  if (shouldIgnoreEvent(e)) { resetPending(); return; }
  if (e.key === "Escape") { resetPending(); clearSelection(); return; }

  const token = eventToToken(e);
  if (!token) {
    if (e.metaKey || e.altKey) resetPending();
    return;
  }

  if (!keyState.pending.length && handleCountPrefix(e)) return;

  keyState.repeat = e.repeat;
  keyState.pending.push(token);
  const resolved = resolvePending();

  if (resolved === "none") {
    // Consume failed sequences so a typo cannot trigger a standalone action.
    const continuation = keyState.pending.length > 1;
    resetPending();
    if (!continuation) return;
  }

  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
}

/**
 * Looks at keyState.pending and either runs a binding, waits for more keys, or
 * reports "none" when nothing can match.
 */
function resolvePending() {
  const ctx = buildContext();
  const active = keyState.bindings.filter((binding) => !binding.when || binding.when(ctx));
  const pending = keyState.pending;

  const candidates = active.filter((binding) => startsWithTokens(binding.tokens, pending));
  if (!candidates.length) return "none";

  const exact = candidates.find((binding) => binding.tokens.length === pending.length);
  const longer = candidates.some((binding) => binding.tokens.length > pending.length);

  clearTimeout(keyState.timer);

  if (exact && !longer) {
    runBinding(exact);
    return "ran";
  }

  updateShowcmd();
  keyState.timer = window.setTimeout(() => {
    if (exact) runBinding(exact);
    else resetPending();
  }, SEQUENCE_TIMEOUT_MS);
  return "waiting";
}

function runBinding(binding) {
  const hasCount = Boolean(keyState.count);
  const count = hasCount ? Math.min(MAX_COUNT, Math.max(1, Number(keyState.count))) : 1;
  const repeat = keyState.repeat;
  resetPending();

  try {
    const result = executeAction(binding, { ...buildContext(), count, hasCount, repeat, binding });
    if (result && typeof result.catch === "function") {
      result.catch((error) => console.warn(`[keybinds] ${binding.keys} failed`, error));
    }
  } catch (error) {
    console.warn(`[keybinds] ${binding.keys} failed`, error);
  }
}

function buildContext() {
  return { url: new URL(location.href), focusState };
}

function resetPending() {
  keyState.pending = [];
  keyState.count = "";
  clearTimeout(keyState.timer);
  keyState.timer = null;
  updateShowcmd();
}

function startsWithTokens(tokens, prefix) {
  if (prefix.length > tokens.length) return false;
  return prefix.every((token, index) => tokens[index] === token);
}

// --- key parsing ---

function parseKeys(keys) {
  return keys.match(/<[^>]+>|./gu) || [];
}

function eventToToken(e) {
  if (MODIFIER_KEYS.has(e.key)) return null;

  // Leave Cmd/Alt shortcuts to the browser and OS (Cmd+L, Alt+Left, ...).
  if (e.metaKey || e.altKey) return null;

  const named = NAMED_KEYS[e.key];
  if (e.ctrlKey) {
    const key = named || e.key.toLowerCase();
    return `<C-${e.shiftKey ? "S-" : ""}${key}>`;
  }

  if (named) return e.shiftKey && named !== "Space" ? `<S-${named}>` : `<${named}>`;
  if (e.key.length === 1) return e.key;
  return null;
}

function handleCountPrefix(e) {
  if (e.ctrlKey || e.altKey || e.metaKey || !/^\d$/.test(e.key)) return false;

  // Vim-style counts start with 1-9; 0 is only part of an existing count.
  if (e.key === "0" && !keyState.count) return false;

  keyState.count = `${keyState.count}${e.key}`.slice(0, 3);
  clearTimeout(keyState.timer);
  keyState.timer = window.setTimeout(resetPending, COUNT_TIMEOUT_MS);
  updateShowcmd();

  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  return true;
}

// --- text fields ---

function getDeepActiveElement() {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function isTextField(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT" && !["checkbox", "radio", "range", "button", "submit", "reset", "file", "color"].includes(el.type)) return true;
  if (el.isContentEditable) return true;
  const role = el.getAttribute("role");
  if (role === "textbox" || role === "searchbox" || role === "combobox") return true;
  return false;
}

function isEventFromUi(e) {
  return Boolean(ui.host) && e.composedPath().includes(ui.host);
}

function shouldIgnoreEvent(e) {
  // IME composition — never intercept
  if (e.isComposing) return true;

  // Our own picker input handles its own keys.
  if (isEventFromUi(e)) return true;

  // Shadow DOM hides the real target from document.activeElement, so check
  // both the deep active element and the event's composed path.
  const active = getDeepActiveElement();
  const target = e.composedPath()[0];
  const typing = isTextField(active) || isTextField(target);

  // Escape blurs text fields to re-enter "normal mode"
  if (e.key === "Escape" && typing) {
    (isTextField(active) ? active : target).blur?.();
    document.activeElement?.blur?.();
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  // In a text field — let the keypress through
  return typing;
}


const focusState = { group: null, index: -1, item: null };

function executeAction(binding, ctx = {}) {
  const { count = 1, repeat = false } = ctx;
  const { action } = binding;

  if (typeof action === "function") {
    return action({ ...ctx, focusState, binding, count });
  }

  switch (action) {
    case "click": {
      const el = document.querySelector(binding.selector);
      if (el) el.click();
      break;
    }

    case "navigate": {
      // Use YouTube's SPA navigation if available, otherwise pushState
      if (window.yt?.navigate) {
        window.yt.navigate(binding.url);
      } else {
        window.location.href = binding.url;
      }
      break;
    }

    case "focusNext":
    case "focusPrev":
    case "focusDown":
    case "focusUp": {
      const layout = getGridLayout(binding.group);
      const target = resolveGridTarget(layout, action, count);
      if (target) highlightItem(target, layout, { repeat });
      break;
    }

    case "scroll": {
      const target = document.querySelector(binding.selector);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
      break;
    }

    default:
      console.warn(`[keybinds] Unknown action: ${action}`);
  }
}


function getGridLayout(group) {
  const nodes = Array.from(document.querySelectorAll(group))
    .filter((el) => !el.parentElement?.closest(group))
    .map((el, sourceIndex) => {
      const rect = el.getBoundingClientRect();
      return {
        el,
        sourceIndex,
        rect,
        centerX: rect.left + rect.width / 2,
        centerY: rect.top + rect.height / 2,
      };
    })
    .filter(({ el, rect }) => isVisibleItem(el, rect))
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left || a.sourceIndex - b.sourceIndex);

  const rows = [];
  for (const node of nodes) {
    const row = rows[rows.length - 1];
    if (row && isSameRow(node, row)) {
      addToRow(row, node);
    } else {
      rows.push(createRow(node));
    }
  }

  const flat = [];
  rows.forEach((row, rowIndex) => {
    row.items.sort((a, b) => a.rect.left - b.rect.left || a.sourceIndex - b.sourceIndex);
    row.items.forEach((node, colIndex) => {
      node.rowIndex = rowIndex;
      node.colIndex = colIndex;
      flat.push(node);
    });
  });

  return { group, rows, flat };
}

function isVisibleItem(el, rect) {
  if (rect.width < 20 || rect.height < 20) return false;
  if (el.closest("[hidden], [aria-hidden='true']")) return false;
  const style = window.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

function createRow(node) {
  return {
    items: [node],
    top: node.rect.top,
    bottom: node.rect.bottom,
    centerY: node.centerY,
    avgHeight: node.rect.height,
  };
}

function addToRow(row, node) {
  row.items.push(node);
  row.top = Math.min(row.top, node.rect.top);
  row.bottom = Math.max(row.bottom, node.rect.bottom);
  row.centerY = row.items.reduce((sum, item) => sum + item.centerY, 0) / row.items.length;
  row.avgHeight = row.items.reduce((sum, item) => sum + item.rect.height, 0) / row.items.length;
}

function isSameRow(node, row) {
  const overlap = Math.min(node.rect.bottom, row.bottom) - Math.max(node.rect.top, row.top);
  const minHeight = Math.min(node.rect.height, row.avgHeight);
  if (overlap > minHeight * 0.35) return true;

  const threshold = Math.max(24, minHeight * 0.45);
  return Math.abs(node.centerY - row.centerY) <= threshold;
}

function resolveGridTarget(layout, action, count = 1) {
  if (!layout.flat.length) return null;

  if (focusState.group !== layout.group) {
    focusState.group = layout.group;
    clearSelection();
  }

  const steps = Math.min(MAX_COUNT, Math.max(1, Number(count) || 1));
  const current = getCurrentNode(layout);
  let target = current || layout.flat[0];
  let remaining = current ? steps : Math.max(0, steps - 1);
  const preferredX = target.centerX;

  while (remaining > 0) {
    const next = getGridStepTarget(layout, target, action, preferredX);
    if (!next || next === target) break;
    target = next;
    remaining -= 1;
  }

  return target.el;
}

function getGridStepTarget(layout, current, action, preferredX) {
  if (action === "focusNext") return getHorizontalTarget(layout, current, 1);
  if (action === "focusPrev") return getHorizontalTarget(layout, current, -1);
  if (action === "focusDown") return getVerticalTarget(layout, current, 1, preferredX);
  if (action === "focusUp") return getVerticalTarget(layout, current, -1, preferredX);
  return current;
}

function getCurrentNode(layout) {
  return layout.flat.find((node) => node.el === focusState.item) || null;
}

function getHorizontalTarget(layout, current, direction) {
  const row = layout.rows[current.rowIndex].items;
  const nextCol = current.colIndex + direction;

  if (row[nextCol]) return row[nextCol];

  const nextRow = layout.rows[current.rowIndex + direction];
  if (!nextRow) return current;

  return direction > 0 ? nextRow.items[0] : nextRow.items[nextRow.items.length - 1];
}

function getVerticalTarget(layout, current, direction, preferredX = current.centerX) {
  const nextRow = layout.rows[current.rowIndex + direction];
  if (!nextRow) return current;

  return nextRow.items.reduce((best, candidate) => {
    const bestDistance = Math.abs(best.centerX - preferredX);
    const candidateDistance = Math.abs(candidate.centerX - preferredX);
    return candidateDistance < bestDistance ? candidate : best;
  }, nextRow.items[0]);
}

function highlightItem(target, layout, { repeat = false, block = "center" } = {}) {
  clearSelection();
  if (!target) return;

  focusState.group = layout.group;
  target.classList.add("keybinds-highlight");
  target.scrollIntoView({ behavior: repeat ? "instant" : "smooth", block });

  focusState.item = target;
  focusState.index = layout.flat.findIndex((node) => node.el === target);

  // Try to focus the first link inside for accessibility
  const link = target.querySelector("a[href]");
  if (link) link.focus({ preventScroll: true });
  else {
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
}

function clearSelection() {
  focusState.item?.classList.remove("keybinds-highlight");
  focusState.item = null;
  focusState.index = -1;
}

const ui = { host: null, root: null, showcmd: null };

function ensureUi() {
  if (ui.host?.isConnected) return;
  ui.host = document.createElement("div");
  ui.host.dataset.keybindsUi = "";
  ui.host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important";
  ui.root = ui.host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { color-scheme: dark; }
    .showcmd { position:fixed;right:24px;bottom:24px;padding:5px 10px;border-radius:6px;
      color:#9ecbff;background:#111827;font:600 14px monospace; }
    .backdrop { position:absolute;inset:0;background:#01040999;pointer-events:auto;
      display:grid;place-items:center; }
    .help { box-sizing:border-box;width:min(780px,calc(100vw - 32px));max-height:80vh;
      overflow:auto;padding:24px;border:1px solid #30363d;border-radius:12px;
      background:#0d1117;color:#e6edf3;font:14px/1.6 system-ui; }
    h2 { margin:0 0 12px;font-size:18px; } h3 { color:#58a6ff;font-size:13px;margin:12px 0 4px; }
    .groups { columns:2 280px; } section { break-inside:avoid; }
    .row { display:flex;gap:12px; } kbd { min-width:70px;color:#ffa657;font:13px/1.7 monospace; }
    .hint { color:#8b949e;margin:16px 0 0; }
  `;
  ui.showcmd = document.createElement("div");
  ui.showcmd.className = "showcmd";
  ui.showcmd.hidden = true;
  ui.root.append(style, ui.showcmd);
  document.documentElement.append(ui.host);
}

function updateShowcmd() {
  const text = `${keyState.count}${keyState.pending.join("")}`;
  if (!text && !ui.host) return;
  ensureUi();
  ui.showcmd.textContent = text;
  ui.showcmd.hidden = !text;
}

function showHelp() {
  ensureUi();
  const previousFocus = document.activeElement;
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  const panel = document.createElement("div");
  panel.className = "help";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", "YouTube Vim Keybinds");
  panel.tabIndex = -1;
  const heading = document.createElement("h2");
  heading.textContent = "YouTube Vim Keybinds";
  const groups = document.createElement("div");
  groups.className = "groups";
  const sections = new Map();
  for (const binding of keyState.bindings) {
    if (!binding.desc) continue;
    const name = binding.category || "Other";
    if (!sections.has(name)) {
      const section = document.createElement("section");
      const title = document.createElement("h3");
      title.textContent = name;
      section.append(title);
      sections.set(name, section);
      groups.append(section);
    }
    const row = document.createElement("div");
    row.className = "row";
    const key = document.createElement("kbd");
    key.textContent = binding.keys;
    const label = document.createElement("span");
    label.textContent = binding.desc;
    row.append(key, label);
    sections.get(name).append(row);
  }
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = "Counts: 5j, 10G · Esc clears selection · Esc / ? / q closes help";
  panel.append(heading, groups, hint);
  backdrop.append(panel);
  ui.root.append(backdrop);
  const close = () => {
    backdrop.remove();
    keyState.modal = null;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  };
  keyState.modal = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (["Escape", "?", "q", "Enter"].includes(e.key)) close();
    if (e.key === "j") panel.scrollBy({ top: 60 });
    if (e.key === "k") panel.scrollBy({ top: -60 });
  };
  panel.addEventListener("keydown", (e) => keyState.modal?.(e));
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  panel.focus({ preventScroll: true });
}
