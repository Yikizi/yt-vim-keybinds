// Load the real unpacked extension in a disposable browser profile. Requests are
// answered locally: no account actions, cookies or live YouTube likes are used.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import puppeteer from "puppeteer-core";

const extension = resolve("extension");
const profile = await mkdtemp(`${tmpdir()}/yt-vim-test-`);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || "/opt/helium-browser-bin/helium",
  userDataDir: profile,
  headless: true,
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--no-sandbox", "--disable-gpu", `--load-extension=${extension}`, `--disable-extensions-except=${extension}`],
});

const cards = Array.from({ length: 30 }, (_, i) => `<ytd-rich-item-renderer id="video-${i}"><yt-lockup-view-model><a href="/watch?v=video-${i}">Video ${i}</a></yt-lockup-view-model></ytd-rich-item-renderer>`).join("");
const comment = (id, reply = false) => `<ytd-comment-view-model id="${id}"><p>${id}</p><div id="like-button"><button aria-pressed="false" onclick="this.setAttribute('aria-pressed',this.getAttribute('aria-pressed')!=='true');window.likes.push('${id}')">Like</button></div>${reply ? "" : `<div id="reply-button-end"><button onclick="window.composeOpened=true">Reply</button></div><div id="more-replies-sub-thread"><button aria-expanded="false" onclick="document.getElementById('${id}-replies').hidden=false;this.setAttribute('aria-expanded','true')">Replies</button></div>`}</ytd-comment-view-model>`;
const fixture = `<!doctype html><html><head><style>
  body { margin:0;padding:20px;font:16px sans-serif; }
  input { width:300px;height:35px; } button { min-width:70px;height:36px; }
  .videos { display:grid;grid-template-columns:repeat(3,1fr);gap:20px; }
  ytd-rich-item-renderer { display:block;height:180px;background:#eee; }
  yt-lockup-view-model { display:block;height:100%; }
  ytd-comments,ytd-comment-thread-renderer,ytd-comment-replies-renderer { display:block; }
  ytd-comment-view-model { display:block;min-height:140px;border:1px solid #aaa;margin:12px; }
  [hidden] { display:none!important; }
  ytd-watch-metadata { display:block;padding:10px; }
  ytd-comment-replies-renderer { margin-left:60px; }
</style></head><body>
  <input id="search" name="search_query"><div id="editor" contenteditable="true" style="min-height:30px"></div>
  <div hidden><ytd-watch-metadata><like-button-view-model><button onclick="window.likes.push('hidden-video')">Hidden like</button></like-button-view-model></ytd-watch-metadata><ytd-comments>${comment("hidden-comment", true)}</ytd-comments></div>
  <ytd-watch-metadata><like-button-view-model><button aria-pressed="false" onclick="this.setAttribute('aria-pressed',this.getAttribute('aria-pressed')!=='true');window.likes.push('video')">Like video</button></like-button-view-model></ytd-watch-metadata>
  <div class="videos">${cards}</div>
  <ytd-comments>
    <ytd-comment-thread-renderer>${comment("c0")}<ytd-comment-replies-renderer id="c0-replies" hidden>${comment("r0", true)}${comment("r1", true)}</ytd-comment-replies-renderer></ytd-comment-thread-renderer>
    <ytd-comment-thread-renderer>${comment("c1")}<ytd-comment-replies-renderer id="c1-replies" hidden>${comment("r2", true)}</ytd-comment-replies-renderer></ytd-comment-thread-renderer>
    <ytd-comment-thread-renderer>${comment("c2", true)}</ytd-comment-thread-renderer>
  </ytd-comments>
  <a id="short" href="/shorts/abc123">Short</a>
  <script>window.likes=[];window.nativeKeys=[];window.addEventListener('keydown',e=>window.nativeKeys.push(e.key));</script>
</body></html>`;

let checks = 0;
function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name);
  console.log(`✓ ${name}`);
  checks++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 800 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on("request", (request) => request.resourceType() === "document"
    ? request.respond({ status: 200, contentType: "text/html", body: fixture }) : request.abort());
  const load = async (path = "/watch?v=test") => {
    await page.goto(`https://www.youtube.com${path}`, { waitUntil: "load" });
    await sleep(200);
  };
  const keys = async (...sequence) => { for (const key of sequence) await page.keyboard.press(key); await sleep(80); };
  const selected = () => page.evaluate(() => document.querySelector(".keybinds-highlight")?.id || null);
  const showcmd = () => page.evaluate(() => {
    const el = document.querySelector("[data-keybinds-ui]")?.shadowRoot.querySelector(".showcmd");
    return el && !el.hidden ? el.textContent : "";
  });

  await load();
  await keys("g", "u");
  check("invalid sequence cannot toggle a like", await page.evaluate(() => window.likes), []);
  await page.$eval("#video-0", el => el.style.outlineOffset = "7px");
  await keys("j");
  check("real extension loads and selects the first card", await selected(), "video-0");
  await keys("j");
  check("j keeps the grid column without counting nested cards twice", await selected(), "video-3");
  check("moving preserves existing inline styles", await page.$eval("#video-0", el => el.style.outlineOffset), "7px");
  await keys("2", "j");
  check("counted vertical movement", await selected(), "video-9");
  await keys("g");
  check("pending sequence shown", await showcmd(), "g");
  await keys("g");
  check("gg selects first video", await selected(), "video-0");
  check("finished sequence hidden", await showcmd(), "");
  await keys("G");
  check("G selects last loaded video", await selected(), "video-29");
  await keys("5", "G");
  check("5G selects fifth video", await selected(), "video-4");
  await keys("g"); await sleep(1100);
  check("unfinished sequence expires", await showcmd(), "");
  await keys("g", "Escape", "j");
  check("Escape clears pending sequence and selection", await selected(), "video-0");
  await keys("?");
  check("help contains common actions", await page.evaluate(() => document.querySelector("[data-keybinds-ui]").shadowRoot.querySelector(".help").textContent.includes("Browse comments")), true);
  await keys("j");
  check("help does not move the underlying selection", await selected(), "video-0");
  await keys("Escape");
  check("help closes with Escape", await page.evaluate(() => !!document.querySelector("[data-keybinds-ui]").shadowRoot.querySelector(".help")), false);
  await keys("/");
  await page.keyboard.type("ggju");
  check("search focus and typing pass through", await page.$eval("#search", (e) => e.value), "ggju");
  await keys("Escape");
  check("Escape leaves the input", await page.evaluate(() => document.activeElement.id), "");
  await page.focus("#editor"); await page.keyboard.type("ggju");
  check("contenteditable typing is untouched", await page.$eval("#editor", (e) => e.textContent), "ggju");
  await keys("Escape");
  await page.evaluate(() => {
    const host = document.createElement("div"); host.id = "shadow-field";
    const root = host.attachShadow({mode:"open"}); root.innerHTML = '<input id="deep">';
    document.body.append(host); root.querySelector("input").focus();
  });
  await page.keyboard.type("ggju");
  check("shadow-root input is untouched", await page.evaluate(() => document.querySelector("#shadow-field").shadowRoot.querySelector("input").value), "ggju");
  await keys("Escape", "g", "g"); await sleep(600);
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.down("Control"); await keys("d"); await page.keyboard.up("Control");
  check("Ctrl-d scrolls and selection follows", await page.evaluate((before) => scrollY > before && document.querySelector('.keybinds-highlight').getBoundingClientRect().top < innerHeight, before), true);
  const down = await page.evaluate(() => scrollY);
  await page.keyboard.down("Control"); await keys("u"); await page.keyboard.up("Control");
  check("Ctrl-u scrolls back up", await page.evaluate((down) => scrollY < down, down), true);
  const current = await selected();
  check("Ctrl-Shift-u is left to the browser", await page.evaluate(() => {
    const event = new KeyboardEvent("keydown", { key:"U",ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true });
    window.dispatchEvent(event); return event.defaultPrevented;
  }), false);
  check("IME composition is left alone", await page.evaluate(() => {
    const event = new KeyboardEvent("keydown", { key:"j",isComposing:true,bubbles:true,cancelable:true });
    window.dispatchEvent(event); return event.defaultPrevented;
  }), false);
  check("modifier and IME tests preserve selection", await selected(), current);
  await keys("g", "c");
  check("gc selects first visible comment, ignoring hidden duplicate containers", await selected(), "c0");
  await keys("j"); check("j selects next top-level comment", await selected(), "c1");
  await keys("k"); check("k selects previous comment", await selected(), "c0");
  await keys("u"); check("u likes selected comment only", await page.evaluate(() => window.likes), ["c0"]);
  await keys("u"); check("u toggles comment like off", await page.$eval("#c0 #like-button button", (e) => e.getAttribute("aria-pressed")), "false");
  await keys("l"); check("l opens replies and selects first reply", await selected(), "r0");
  check("l does not open the reply composer", await page.evaluate(() => !!window.composeOpened), false);
  await keys("j"); check("j browses visible replies", await selected(), "r1");
  await keys("h"); check("h selects parent comment", await selected(), "c0");
  await keys("G"); check("G in comments stays in comments", await selected(), "c2");
  await keys("g", "v", "u"); check("gv then u likes video", await page.evaluate(() => window.likes.at(-1)), "video");
  await keys("g");
  await page.evaluate(() => document.dispatchEvent(new Event("yt-navigate-start")));
  check("SPA navigation clears pending keys", await showcmd(), "");
  check("SPA navigation clears selection", await selected(), null);
  await keys("g", "s");
  await page.waitForFunction(() => location.pathname === "/feed/subscriptions");
  check("gs opens subscriptions", new URL(page.url()).pathname, "/feed/subscriptions");
  await sleep(200); await keys("g", "h");
  await page.waitForFunction(() => location.pathname === "/");
  check("gh opens home", new URL(page.url()).pathname, "/");
  for (const [href, ctrlKey] of [["https://example.org/shorts/x", false], ["/shorts/x", true]]) {
    check("preserve external and modified Shorts clicks", await page.evaluate((href, ctrlKey) => {
      const link = document.createElement("a");
      link.href = href;
      document.body.append(link);
      let reached = false;
      link.onclick = (e) => { reached = true; e.preventDefault(); };
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey }));
      return reached;
    }, href, ctrlKey), true);
  }
  await load("/shorts/abc123");
  await page.waitForFunction(() => location.pathname === "/watch");
  check("Shorts guard survives build", new URL(page.url()).searchParams.get("v"), "abc123");
  check("no runtime errors", errors, []);
  console.log(`\n${checks} checks passed`);
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
