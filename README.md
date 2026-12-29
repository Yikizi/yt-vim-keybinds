# yt-vim-keybinds

Vim-style keyboard navigation for YouTube, packaged as both a userscript and a standard WebExtension.

## Shortcuts

- `h` / `l` — move previous/next video in visual order
- `j` / `k` — move down/up in the same visual column
- Numeric prefixes work: `10k`, `5j`, `3l`, ...
- `gg` / `G` — first / last loaded video or comment (`5G` → fifth)
- `Ctrl-d` / `Ctrl-u` — half page down/up, selection follows
- `zz` / `zt` / `zb` — align selection at center / top / bottom
- `o` — open selected video
- `O` — open selected video in a new tab
- `y` — copy selected video URL
- `w` — add selected video to Watch Later
- `x` — hide selected video / mark not interested when YouTube exposes that action
- `gh` — home
- `gs` (or `s`) — subscriptions
- `/` — focus YouTube search
- `u` — like / unlike the playing video, or the selected comment in comment mode
- `gc` — enter comments and select the first loaded comment
- In comments: `j` / `k` next/previous comment, `l` open replies, `h` return to parent
- `gv` — leave comments and return to video navigation
- `?` — shortcut help; `Esc`, `?`, or `q` closes it
- Pending key sequences and counts appear at the bottom right
- An invalid sequence is cancelled. Select a video before using `x` or `w`.
- `Esc` in text fields — blur back to normal navigation
- `Esc` elsewhere — cancel a pending sequence and clear selection

YouTube comments load on demand; `gc` scrolls them into view. `G` reaches the last
**loaded** item, not the end of an infinite feed. Liking uses YouTube's own buttons
and requires being signed in. Typing, IME composition and browser Cmd/Alt shortcuts
are left alone. Navigation resets when YouTube changes pages.

Shorts still open in the regular video player. There is deliberately no shortcut
to the Shorts feed; the redirect lives in the source and survives rebuilding.

## Files

- `engine.js` — generic keybinding/navigation engine
- `sites/youtube.user.js` — YouTube-specific bindings/actions
- `dist/youtube.user.js` — built userscript installed into Userscripts
- `extension/` — unpacked WebExtension for Helium/Chromium/Firefox browsers
- `scripts/build.mjs` — bundles engine + site script and writes extension files

## Build

```bash
pnpm build
```

This writes:

- `dist/youtube.user.js`
- `extension/manifest.json`
- `extension/youtube.user.js`

## Safari Userscripts

```bash
pnpm install:safari-userscripts
```

Safari Userscripts live path:

```text
~/Library/Containers/com.userscripts.macos.Userscripts-Extension/Data/Documents/scripts/youtube.user.js
```

## Chromium / Helium / Brave / Chrome / Edge

1. Run `pnpm build`.
2. Open the browser extensions page, e.g. `chrome://extensions`.
3. Enable developer mode.
4. Choose **Load unpacked**.
5. Select this folder:

Select `extension/` inside your checkout (on ThinkPad:
`/home/mattias/projects/yt-vim-keybinds/extension`).

Build changes with `pnpm build`, then reload the extension in `chrome://extensions`
and refresh the YouTube tab. No separate copy of the extension is needed. Avoid
enabling another keyboard-navigation extension on YouTube at the same time.

## Tests

```bash
pnpm install
pnpm test
```

The smoke test loads the real unpacked extension in a disposable Helium profile
and serves local YouTube-shaped fixtures. It checks navigation, counts, help,
text inputs (including shadow DOM), comment replies, like-button targeting,
page changes and Shorts redirects. No real likes or account actions are sent.
Set `CHROME_PATH` to another Chromium binary with unpacked-extension support.
On this Linux machine, run GUI/browser checks within `agent-desktop`.

## Firefox

Temporary dev install:

1. Run `pnpm build`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…**.
4. Select:

```text
/Users/mattias/projects/yt-vim-keybinds/extension/manifest.json
```

Permanent Firefox install requires packaging/signing an `.xpi` through Mozilla Add-ons, unless using a Firefox build/profile that allows unsigned extensions.

## Package WebExtension zip

```bash
pnpm package:extension
```

Output:

```text
dist/yt-vim-keybinds-extension.zip
```
