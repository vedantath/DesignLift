# DesignLift Privacy Policy

Last updated: December 23, 2026

DesignLift is a Chrome extension that turns an element on a web page into an HTML, JSX or CSS snippet. It processes everything on your computer. The developer doesn't receive, collect or sell any of your data.

## What DesignLift handles

DesignLift reads a page only when you ask it to. When you press **Inspect Element** and click an element, it reads that element's content and styles to build a snippet. It saves:

| Data | Details |
| --- | --- |
| Captured snippet | The element's markup and styles, including its visible text and any link or image addresses |
| Capture details | The page address, element type, size and time of capture |
| Preferences | Your chosen output format and the JSX setting |

While you're inspecting, it also keeps the ID of the tab being inspected until inspecting is stopped or the browser session ends.

A captured element can contain personal or sensitive information if the page shows it, such as a name or email address on a signed-in page. DesignLift removes scripts, iframes, inline event handlers, `data-*` attributes, `javascript:` URLs and the `value` attributes of password and hidden inputs, but it keeps visible text.

## Where it is stored

Data is stored in Chrome's extension storage on your computer. DesignLift makes no network requests of its own, has no server and uses no analytics, advertising or tracking.

Code is copied to your clipboard only when you press **Copy Code**.

## How long it is kept

DesignLift keeps your 10 most recent captures; older ones are removed as you add new ones. You can delete all captures at any time with **Clear**. Uninstalling the extension deletes everything it stored.

## Sharing

DesignLift doesn't send or share your data with anyone. Its use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Permissions

| Permission | Why it's needed |
| --- | --- |
| `activeTab` | Access to the current tab, granted when you click the toolbar icon |
| `scripting` | Adding the element inspector to that tab |
| `sidePanel` | Showing the interface |
| `storage` | Saving captures and preferences on your computer |

## Changes and contact

Changes to this policy will be posted on this page with a new date. For questions, [open an issue on GitHub](https://github.com/vedantath/DesignLift/issues).
