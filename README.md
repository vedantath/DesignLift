# DesignLift

A Chrome extension that turns any element on a web page into a reusable snippet. Click a component and get HTML or JSX with Tailwind classes, or HTML with plain CSS.

[![Available in the Chrome Web Store](https://img.shields.io/chrome-web-store/v/cfjphgcaamljbogeehgobjfioelndjhh?label=Available%20in%20the%20Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/cfjphgcaamljbogeehgobjfioelndjhh)

Built with vanilla JavaScript on Manifest V3, with no dependencies and no build step.

![DesignLift demo: hovering over a pricing page, selecting a card with the up arrow, clicking to capture it, then viewing it as Tailwind, JSX and CSS and copying the code](assets/demo.gif)

## What it does

- **Point and click capture.** Hover to highlight an element, then click to capture it along with its children.
- **Precise selection.** Press <kbd>↑</kbd> to select the parent and <kbd>↓</kbd> to step back down.
- **Three output formats.** Tailwind HTML, Tailwind JSX, or HTML with a `<style>` block.
- **Capture history.** The last 10 snippets are saved locally and can be reopened from the side panel.
- **One-click copy,** with syntax highlighting in the viewer.

## Example

Tailwind HTML output for a small pricing card:

```html
<div class="flex flex-col gap-3 p-6 text-[#111827] bg-white rounded-xl w-80 min-h-[154px]">
  <h3 class="text-lg font-semibold">Pro plan</h3>
  <p class="text-sm text-[#6b7280]">Everything in Free, plus history.</p>
  <a class="py-2 px-4 font-medium text-center text-white bg-[#4f46e5] rounded-lg" href="https://example.com/upgrade">Upgrade</a>
</div>
```

Values that match Tailwind's scale become named utilities (`p-6`, `text-lg`). Anything else becomes an arbitrary value (`bg-[#4f46e5]`), so the number isn't rounded to the nearest step.

## Install

DesignLift runs as an unpacked extension and needs Chrome 116 or later.

1. Clone the repository:
   ```sh
   git clone https://github.com/vedantath/DesignLift.git
   ```
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `DesignLift` folder.

## Use

1. Open a page, then click the DesignLift toolbar icon to open the side panel.
2. Press **Inspect Element**.
3. Hover over the page. Use <kbd>↑</kbd> / <kbd>↓</kbd> to adjust the selection.
4. Click to capture, or press <kbd>Esc</kbd> to cancel.
5. Choose **Tailwind** or **Raw CSS**, tick **JSX** if you want `className`, and press **Copy Code**.

If the panel says it can't access the tab, click the toolbar icon again on that tab. Chrome doesn't allow extensions to inspect `chrome://` pages or the Chrome Web Store.

## How it works

```
Side panel  ──START_INSPECT──▶  Service worker  ──injects──▶  Content script
    ▲                                                              │
    └──────────────────────── captured snippet ────────────────────┘
```

| File | Responsibility |
| --- | --- |
| [`background.js`](background.js) | Opens the side panel, injects the inspector and cleans up when the panel closes |
| [`content.js`](content.js) | Draws the hover overlay, intercepts clicks and reads the DOM and computed styles |
| [`tailwind-mapper.js`](tailwind-mapper.js) | Converts a plain element tree into markup, Tailwind classes and CSS |
| [`sidepanel.js`](sidepanel.js) | Renders output, copies to the clipboard and manages history |

### Engineering decisions

**Computed styles are noisy.** Browsers report a value for every property, including defaults. The mapper compares each element with browser defaults and, for inherited properties such as fonts and colors, with its parent, so that only meaningful styles are emitted.

**Computed styles also lose intent.** `getComputedStyle` turns `width: 100%` or `margin: auto` into pixels. Where the browser supports it, DesignLift reads `computedStyleMap()` to recover the value as written.

**The converter is pure.** `tailwind-mapper.js` never touches the DOM or `chrome.*` APIs. It takes plain objects and returns strings, so it can also be loaded in Node with `require()`.

**Inspecting shouldn't trigger the page.** Many sites react on `mousedown` or `pointerdown`, before `click` fires. The inspector intercepts the whole press sequence, and removes its listeners when inspecting ends.

**Real pages are large and messy.** Capture reads open shadow roots and slotted content, and caps node count and depth so a huge list can't freeze the tab.

## Privacy and security

DesignLift makes no network requests of its own. Captures, including the page URL, are stored in `chrome.storage.local` on your machine, and **Clear** deletes them.

It requests no host permissions, so it can't read pages in the background:

| Permission | Why it's needed |
| --- | --- |
| `activeTab` | Access to the current tab, granted when you click the toolbar icon |
| `scripting` | Injecting the inspector |
| `sidePanel` | Showing the interface |
| `storage` | Saving history and preferences |

Captured markup is sanitized: scripts, iframes, inline event handlers, `data-*` attributes, `javascript:` URLs and the `value` attributes of password and hidden inputs are removed. Visible page text is kept, so check snippets taken from signed-in pages before sharing them.

## Limitations

A snippet is a snapshot of how an element looked at the moment of capture, not a copy of its source.

- Hover and focus states, pseudo-elements, animations and media queries aren't captured, so output isn't responsive by default.
- Class names follow the Tailwind v3 scale. Tailwind v4 renamed some utilities (for example, `rounded-sm` is larger in v4), so check corner radii there.
- Tailwind output assumes Tailwind's base styles (Preflight) are enabled.
- Images and fonts aren't bundled. Images still point to their original URLs, and fonts must be available in your project.
- Content inside iframes and closed shadow roots isn't captured.
