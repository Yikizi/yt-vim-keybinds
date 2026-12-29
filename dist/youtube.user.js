// ==UserScript==
// @name        Keybinds — YouTube
// @namespace   keybinds
// @match       https://www.youtube.com/*
// @grant       none
// @version     0.4.0
// @author      mattias
// @run-at      document-idle
// @description Keyboard shortcuts for YouTube navigation
// ==/UserScript==

(function () {
  "use strict";

  // ═══════════════════════════════════════════
  // Engine
  // ═══════════════════════════════════════════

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

  
  // Inject highlight styles once — using a stylesheet beats inline styles
  // because YouTube's own styles can override normal outlines.
  const style = document.createElement("style");
  style.textContent = `
    .keybinds-highlight {
      outline: 3px solid #58a6ff !important;
      outline-offset: 4px !important;
      border-radius: 8px;
      box-shadow: 0 0 0 6px rgba(88, 166, 255, 0.25) !important;
      position: relative;
      z-index: 10;
    }
  `;
  document.head.appendChild(style);

  // ═══════════════════════════════════════════
  // YouTube bindings
  // ═══════════════════════════════════════════

const VIDEO_SELECTOR = "ytd-rich-item-renderer:has(a[href*='/watch'], a[href*='/shorts/']), ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model:has(a[href*='/watch'], a[href*='/shorts/'])";
const COMMENT_SELECTOR = "ytd-comment-view-model, ytd-comment-renderer";
let navigationMode = "videos";

const MENU_BUTTON_RE = /more actions|more options|action menu|veel toiminguid|rohkem|toiming/i;
const WATCH_LATER_RE = /watch later|hiljem vaat|vaadatavate videote hulka/i;
const REMOVE_RE = /remove|eemalda/i;
const HIDE_RE = /\b(hide|peida)\b|not interested|ei ole huvitatud/i;

function getSelectedVideoCard() {
  if (navigationMode === "comments") return null;
  return (focusState.item?.matches(VIDEO_SELECTOR) ? focusState.item : null) || getGridLayout(VIDEO_SELECTOR).flat[0]?.el;
}

function getVideoUrl(card = getSelectedVideoCard()) {
  if (!card) return null;

  const selectors = [
    "a#video-title-link[href*='/watch']",
    "a#video-title[href*='/watch']",
    "a.ytLockupMetadataViewModelTitle[href*='/watch']",
    "a#thumbnail[href*='/watch']",
    "a[href*='/watch']",
    "a[href*='/shorts/']",
  ];

  for (const selector of selectors) {
    const link = card.querySelector(selector);
    const url = normalizeYouTubeUrl(link?.href || link?.getAttribute("href"));
    if (url) return url;
  }

  return null;
}

function normalizeYouTubeUrl(href) {
  if (!href) return null;

  const url = new URL(href, location.origin);
  const videoId = url.searchParams.get("v");
  if (videoId) return `https://www.youtube.com/watch?v=${videoId}`;

  if (url.pathname.startsWith("/shorts/")) {
    return `${url.origin}${url.pathname}`;
  }

  return null;
}

function openSelectedVideo() {
  const card = getSelectedVideoCard();
  if (!card) return;

  const link = card.querySelector("a#video-title-link, a#video-title, a#thumbnail, a.ytLockupMetadataViewModelTitle, a[href*='/watch'], a[href*='/shorts/']");
  if (link) link.click();
}

function openSelectedVideoInNewTab() {
  const url = getVideoUrl();
  if (!url) {
    showKeybindsToast("No video link found", "error");
    return;
  }

  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function copySelectedVideoUrl() {
  const url = getVideoUrl();
  if (!url) {
    showKeybindsToast("No video link found", "error");
    return;
  }

  try {
    await copyText(url);
    showKeybindsToast("Copied video link");
  } catch (error) {
    console.warn("[keybinds] Copy failed", error);
    showKeybindsToast("Copy failed", "error");
  }
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the textarea fallback. Safari can be picky here.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
  document.body.appendChild(textarea);
  textarea.select();

  const copied = document.execCommand("copy");
  textarea.remove();

  if (!copied) throw new Error("document.execCommand('copy') returned false");
}

function addSelectedVideoToWatchLater() {
  clickSelectedVideoMenuAction({
    patterns: [WATCH_LATER_RE],
    rejectPatterns: [REMOVE_RE],
    success: "Added to Watch later",
    failure: "Watch later action not found",
  });
}

function hideSelectedVideo() {
  clickSelectedVideoMenuAction({
    patterns: [HIDE_RE],
    success: "Hidden",
    failure: "Hide action not found",
    afterClick: (card) => {
      if (focusState.item === card) clearSelection();
    },
  });
}

async function clickSelectedVideoMenuAction({ patterns, rejectPatterns = [], success, failure, afterClick }) {
  const card = focusState.item;
  if (navigationMode !== "videos" || !card?.isConnected || !card.matches(VIDEO_SELECTOR)) {
    showKeybindsToast("No selected video", "error");
    return;
  }

  const menuButton = getVideoMenuButton(card);
  if (!menuButton) {
    showKeybindsToast("Video menu not found", "error");
    return;
  }

  menuButton.click();

  const item = await waitForMenuItem(patterns, rejectPatterns);
  if (!item) {
    closeYouTubeMenu();
    showKeybindsToast(failure, "error");
    return;
  }

  item.click();
  afterClick?.(card);
  showKeybindsToast(success);
}

function getVideoMenuButton(card) {
  const candidates = Array.from(card.querySelectorAll("button, tp-yt-paper-icon-button, [role='button']"))
    .filter((el) => !el.closest("#inline-preview-player, .html5-video-player, a[href], ytd-thumbnail"));

  return candidates.find((el) => MENU_BUTTON_RE.test(getElementLabel(el)))
    || card.querySelector("ytd-menu-renderer button, ytd-menu-renderer tp-yt-paper-icon-button, yt-lockup-metadata-view-model button");
}

function waitForMenuItem(patterns, rejectPatterns = [], timeoutMs = 1500) {
  return new Promise((resolve) => {
    const started = Date.now();

    const tick = () => {
      const item = findMenuItem(patterns, rejectPatterns);
      if (item) {
        resolve(item);
        return;
      }

      if (Date.now() - started >= timeoutMs) {
        resolve(null);
        return;
      }

      window.setTimeout(tick, 50);
    };

    tick();
  });
}

function findMenuItem(patterns, rejectPatterns = []) {
  const roots = Array.from(document.querySelectorAll("ytd-popup-container tp-yt-iron-dropdown, ytd-popup-container ytd-menu-popup-renderer"))
    .filter(isActivePopupRoot);

  return roots
    .flatMap((root) => Array.from(root.querySelectorAll("yt-list-item-view-model, ytd-menu-service-item-renderer, ytd-toggle-menu-service-item-renderer, tp-yt-paper-item, [role='menuitem']")))
    .find((el) => {
      const label = getElementLabel(el);
      return patterns.some((pattern) => pattern.test(label)) && !rejectPatterns.some((pattern) => pattern.test(label));
    });
}

function isActivePopupRoot(root) {
  const style = window.getComputedStyle(root);
  return root.getAttribute("aria-hidden") !== "true" && style.display !== "none" && style.visibility !== "hidden";
}

function getElementLabel(el) {
  return [
    el.getAttribute("aria-label"),
    el.getAttribute("title"),
    el.textContent,
  ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function closeYouTubeMenu() {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

function showKeybindsToast(message, kind = "ok") {
  document.querySelector(".keybinds-toast")?.remove();

  const toast = document.createElement("div");
  toast.className = "keybinds-toast";
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed;
    right: 24px;
    bottom: 24px;
    z-index: 2147483647;
    padding: 10px 14px;
    border-radius: 999px;
    background: ${kind === "error" ? "#8b1e1e" : "#111827"};
    color: white;
    font: 600 13px -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  `;

  document.documentElement.appendChild(toast);
  window.setTimeout(() => toast.remove(), 1400);
}

function jumpToVideo({ count, hasCount, repeat }, last = false) {
  const layout = getGridLayout(navigationMode === "comments" ? COMMENT_SELECTOR : VIDEO_SELECTOR);
  const index = hasCount ? Math.min(count, layout.flat.length) - 1 : last ? layout.flat.length - 1 : 0;
  const target = layout.flat[index];
  if (target) highlightItem(target.el, layout, { repeat });
}

function halfPage(direction, { count }) {
  const group = navigationMode === "comments" ? COMMENT_SELECTOR : VIDEO_SELECTOR;
  const layout = getGridLayout(group);
  if (!layout.flat.length) {
    window.scrollBy({ top: direction * innerHeight * 0.5 * count, behavior: "instant" });
    return;
  }
  const current = getCurrentNode(layout);
  const x = current?.centerX ?? innerWidth / 2;
  const visibleY = current && current.centerY >= 0 && current.centerY <= innerHeight
    ? current.centerY : innerHeight / 2;
  window.scrollBy({ top: direction * innerHeight * 0.5 * count, behavior: "instant" });
  // Remeasure after scrolling; the cursor follows the viewport, keeping its column.
  const nextLayout = getGridLayout(group);
  const visible = nextLayout.flat.filter((node) => node.rect.bottom > 64 && node.rect.top < innerHeight);
  const target = visible.reduce((best, node) => {
    const score = (candidate) => Math.abs(candidate.centerY - visibleY) + Math.abs(candidate.centerX - x);
    return !best || score(node) < score(best) ? node : best;
  }, null);
  if (target) highlightItem(target.el, nextLayout, { repeat: true, block: "nearest" });
}

function alignSelected(block, { repeat }) {
  const card = focusState.item || getSelectedVideoCard();
  if (card) card.scrollIntoView({ behavior: repeat ? "instant" : "smooth", block });
}

function visibleElements(root, selector) {
  return [...root.querySelectorAll(selector)].filter((el) => isVisibleItem(el, el.getBoundingClientRect()));
}

function commentLayout() {
  const layout = getGridLayout(COMMENT_SELECTOR);
  // A thread may be indented; j/k follows reading order, not visual columns.
  layout.flat.sort((a, b) => a.rect.top - b.rect.top || a.sourceIndex - b.sourceIndex);
  return layout;
}

function selectedComment() {
  return navigationMode === "comments" && focusState.item?.isConnected && focusState.item.matches(COMMENT_SELECTOR)
    ? focusState.item : null;
}

function move(direction, ctx) {
  if (navigationMode !== "comments") {
    return executeAction({ action: { j: "focusDown", k: "focusUp", h: "focusPrev", l: "focusNext" }[direction], group: VIDEO_SELECTOR }, ctx);
  }
  if (direction === "h") return commentParent();
  if (direction === "l") return commentReplies();
  const layout = commentLayout();
  const current = selectedComment();
  const index = layout.flat.findIndex((node) => node.el === current);
  const next = index < 0 ? 0 : Math.max(0, Math.min(layout.flat.length - 1, index + (direction === "j" ? 1 : -1) * ctx.count));
  const target = layout.flat[next];
  if (target) highlightItem(target.el, layout, ctx);
}

async function waitForVisible(getItems, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const items = getItems();
    if (items.length) return items;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [];
}

async function goComments() {
  const container = visibleElements(document, "ytd-comments")[0];
  if (!container) return showKeybindsToast("Open a video to browse its comments", "error");
  navigationMode = "comments";
  clearSelection();
  container.scrollIntoView({ block: "start", behavior: "instant" });
  const url = location.href;
  let layout;
  const items = await waitForVisible(() => (layout = commentLayout()).flat);
  if (navigationMode !== "comments" || location.href !== url) return;
  if (items[0]) highlightItem(items[0].el, layout);
  else showKeybindsToast("No comments loaded — comments may be disabled", "error");
}

function goVideos() {
  navigationMode = "videos";
  clearSelection();
  visibleElements(document, "#movie_player, ytd-reel-video-renderer[is-active]")[0]?.scrollIntoView({ block: "center" });
  showKeybindsToast("Video navigation");
}

function commentParent() {
  const comment = selectedComment();
  if (!comment) return;
  const thread = comment.closest("ytd-comment-thread-renderer");
  const parent = comment.parentElement?.closest(COMMENT_SELECTOR);
  const top = parent || thread?.querySelector(COMMENT_SELECTOR);
  if (top && top !== comment) highlightItem(top, commentLayout());
  else {
    const collapse = visibleElements(thread || comment, "#less-replies button, #collapse-button button, button[aria-expanded='true']")[0];
    collapse?.click();
  }
}

async function commentReplies() {
  const comment = selectedComment();
  if (!comment) return;
  const thread = comment.closest("ytd-comment-thread-renderer");
  if (!thread) return;
  const buttons = visibleElements(comment, "#more-replies button, #more-replies-sub-thread button, button[aria-expanded='false']");
  const expand = buttons[0] || visibleElements(thread, "#more-replies button, #more-replies-sub-thread button, button[aria-expanded='false']")[0];
  expand?.click();
  const replies = await waitForVisible(() => visibleElements(thread, COMMENT_SELECTOR).filter((el) => el !== comment && el !== thread.querySelector(COMMENT_SELECTOR)), 3000);
  if (selectedComment() !== comment) return;
  if (replies[0]) highlightItem(replies[0], commentLayout());
  else showKeybindsToast("No replies loaded");
}

function likeSelected({ repeat = false } = {}) {
  if (repeat) return;
  const comment = selectedComment();
  if (navigationMode === "comments" && !comment) return showKeybindsToast("Select a comment first", "error");
  const root = comment || visibleElements(document, "ytd-reel-video-renderer[is-active]")[0] || visibleElements(document, "ytd-watch-metadata")[0] || visibleElements(document, "ytd-watch-flexy")[0];
  if (!root) return showKeybindsToast("Open a video to like it", "error");
  const selector = comment ? "#like-button button, #like-button [role='button']" : "like-button-view-model button, #like-button button, #segmented-like-button button";
  const button = visibleElements(root, selector)[0];
  if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") {
    return showKeybindsToast("Like button unavailable", "error");
  }
  button.click();
}

function focusSearch() {
  const input = visibleElements(document, "input[name='search_query'], input#search")[0];
  if (input) { input.focus(); input.select(); }
}

loadKeybinds([
  { keys: "h", action: (ctx) => move("h", ctx), category: "Move", desc: "Previous video / parent comment" },
  { keys: "j", action: (ctx) => move("j", ctx), category: "Move", desc: "Down a row / next comment" },
  { keys: "k", action: (ctx) => move("k", ctx), category: "Move", desc: "Up a row / previous comment" },
  { keys: "l", action: (ctx) => move("l", ctx), category: "Move", desc: "Next video / open replies" },
  { keys: "gg", action: (ctx) => jumpToVideo(ctx), category: "Move", desc: "First video / comment (5gg: fifth)" },
  { keys: "G", action: (ctx) => jumpToVideo(ctx, true), category: "Move", desc: "Last loaded item (5G: fifth)" },
  { keys: "<C-d>", action: (ctx) => halfPage(1, ctx), category: "Move", desc: "Half page down" },
  { keys: "<C-u>", action: (ctx) => halfPage(-1, ctx), category: "Move", desc: "Half page up" },
  { keys: "zz", action: (ctx) => alignSelected("center", ctx), category: "Move", desc: "Center selected video" },
  { keys: "zt", action: (ctx) => alignSelected("start", ctx), category: "Move", desc: "Align selection at top" },
  { keys: "zb", action: (ctx) => alignSelected("end", ctx), category: "Move", desc: "Align selection at bottom" },
  { keys: "s", action: "navigate", url: "/feed/subscriptions", category: "Go", desc: "Subscriptions" },
  { keys: "gh", action: "navigate", url: "/", category: "Go", desc: "Home" },
  { keys: "gs", action: "navigate", url: "/feed/subscriptions", category: "Go", desc: "Subscriptions" },
  { keys: "gc", action: goComments, category: "Go", desc: "Browse comments" },
  { keys: "gv", action: goVideos, category: "Go", desc: "Return to video navigation" },
  { keys: "/", action: focusSearch, category: "Go", desc: "Focus search" },
  { keys: "u", action: likeSelected, category: "Actions", desc: "Like / unlike video or selected comment" },
  { keys: "o", action: openSelectedVideo, category: "Actions", desc: "Open selected video" },
  { keys: "O", action: openSelectedVideoInNewTab, category: "Actions", desc: "Open in a new tab" },
  { keys: "y", action: copySelectedVideoUrl, category: "Actions", desc: "Copy video URL" },
  { keys: "w", action: addSelectedVideoToWatchLater, category: "Actions", desc: "Add to Watch later" },
  { keys: "x", action: hideSelectedVideo, category: "Actions", desc: "Hide / not interested" },
  { keys: "?", action: showHelp, category: "Help", desc: "Show keyboard shortcuts" },
]);

// YouTube reuses the document when navigating between feeds and videos.
document.addEventListener("yt-navigate-start", () => {
  navigationMode = "videos";
  resetPending();
  clearSelection();
});

// == Shorts feed guard ==
(() => {
  function idFromShortsUrl(value) {
    try {
      const u = new URL(value, location.href);
      if (u.origin !== location.origin) return null;
      const m = u.pathname.match(/^\/shorts\/([^/?#]+)/);
      return m ? m[1] : null;
    } catch { return null; }
  }

  function watchUrl(id) {
    return `/watch?v=${encodeURIComponent(id)}`;
  }

  function escapeShortsRoute() {
    const id = idFromShortsUrl(location.href);
    if (id) location.replace(watchUrl(id));
  }

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.('a[href*="/shorts/"]');
    if (!link) return;
    const id = idFromShortsUrl(link.href);
    if (!id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    location.assign(watchUrl(id));
  }, true);

  escapeShortsRoute();
  addEventListener('popstate', escapeShortsRoute);
  addEventListener('yt-navigate-finish', escapeShortsRoute);
})();

})();
