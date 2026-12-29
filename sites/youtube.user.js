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

// --- inline engine (will be bundled later) ---
// ENGINE_PLACEHOLDER
// --- end engine ---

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
