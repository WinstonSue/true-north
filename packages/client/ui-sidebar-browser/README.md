---
description: "Right-Sidebar browser tabs for sandboxed HTTP(S) pages, including loopback services."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sidebar-browser

English | [中文](README.zh.md)

## Summary

Browse HTTP(S) pages, including loopback services, inside independent right-Sidebar tabs. Web uses an iframe with application-managed history; Desktop uses Electron `WebContentsView` with native navigation history and retained pages. Desktop website logins are shared across projects and survive application restart according to each site's expiry rules. The package never injects Electron or Node access into visited content.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Browser is disabled by default in Web profiles and enabled on Desktop. Enable the shipped entry through the Web profile patch to use it. Open **Browser** from the right-Sidebar guide and enter an HTTP(S) URL. Chat HTTP(S) links open here when the [link preference](../ui-chat/README.md) selects **In-App Sidebar**. A host name without a scheme becomes HTTPS. Public and loopback targets use the same default sandbox. Each guide action or delegated message-link activation creates another Browser tab.

### When to choose it

Choose Browser for a Web page that should remain beside the current Session. Choose [Document Preview](../ui-sidebar-documentpreview/README.md) for local files, and use the explicit external-browser action when a site refuses iframe embedding or needs browser capabilities this package withholds.

### Minimal configuration

The package has no plugin configuration. A Web profile enables the shipped entry through its profile patch:

```yaml
- id: ui-sidebar-browser
  disabled: false
```

Client plugins can open a tab through `ctx.sidebarRight.openTab('browser', { params: { url } })`. The optional URL passes the same validation as address-bar input before navigation.

The `browser.new` command opens a separate Browser page in the focused dock pane, replacing a guide and retaining existing content pages. From the conversation or a floating content page, it uses the active dock pane. Desktop defaults to Cmd+T on macOS and Ctrl+T on Windows; Windows and macOS Web use the [shortcut service’s platform defaults](../shortcuts/README.md); Linux Web leaves the command unbound. The guide button uses a blue globe and displays the effective shortcut inline without a duplicate tooltip.

The toolbar provides Back, Forward, Reload, Go, and Open in system browser. Web also offers a per-tab sandbox toggle; disabling it is temporary and displays an amber warning with neutral text. Desktop shows the observed page title. After a restart, Browser shows the saved title and URL; Restore or Reload opens that address only when requested.

-----

In a [Workbench profile](../ui-sidebar-right/README.md#the-expand-button), the Browser and its guest belong to the window. The page stays loaded across main-panel changes, Session switches, and Workbench collapse, and its tab history ends when the window closes.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Protocol policy

The address parser accepts HTTP and HTTPS, including loopback targets. It rejects `file:` URLs, script/data/blob input, embedded credentials, the DSH application origin, and malformed addresses. Document Preview owns local-file rendering.

### Iframe carrier

Web uses `sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"` by default. The frame has no direct download or top-navigation flag. Popups leave the sandbox; in Web, an escaped popup retains its opener and can navigate the top-level application. The visited origin can use its own cookies and Web storage but a cross-origin target cannot read DSH DOM, storage, or API responses. The iframe sends no referrer and adds no package-owned Permissions Policy, so browser defaults and user grants apply. The toolbar can remove the sandbox for the current tab occurrence; the choice is not persisted. An unsandboxed page can navigate the top-level application under browser activation rules and use downloads, modal dialogs, and input locks. The package does not proxy or probe remote pages.

Web records toolbar submissions and typed tab opens. A navigation state machine treats the first iframe load for each controlled revision as known and a later load as proof that the page changed to an unreadable URL. In that unknown state the address is marked, Back, Forward, and external-open are disabled, and Reload returns to the last controlled URL. A remounted body reloads the latest application-known URL and uses its optional initial URL only before the first controlled target. History API and fragment changes that emit no iframe load remain invisible. An iframe `error` event displays a transient load-failure notice until the next controlled load without changing URL history.

### Native readers

Desktop main registers fixed reader implementations with disposable registrations. Plugins contribute additive actions to the root-scoped `sidebar.browser.toolbar.action` list with stable entry ids. Removing the Browser declaration withdraws its toolbar consumers. The toolbar supplies the observed URL and title for the visible selected document after a successful load. Native reads take a registered reader identity and JSON input. Web iframe carriers expose no native reader. Hiding a retained body immediately cancels its read scope and preserves the guest.

Main authorizes the window owner, approved lease, attached primary guest and document generation before and after asynchronous work. Reloading the same URL changes the generation. Trusted extraction runs in a private isolated world and rejects a replacement document before reading it. Readers can perform bounded image GET requests through that guest's session; cookies and arbitrary response bodies never enter the Client protocol. Reader removal stops admission, aborts and drains its pending reads.

### Controller

Each tab's `BrowserController` owns address validation, commands and explicit restoration. `BrowserFrame` supplies carrier-neutral navigation state; the iframe provider maintains its own history, while the Desktop provider receives ordered main-process navigation observations. `BrowserPresentation` mounts the content stage. Slot injection supplies `useBrowserState` and plain callbacks, keeping provider objects and observables out of the React body.

The `browser/` domain owns the toolbar, tab controller and navigation persistence. The `iframe/` and `electron/` domains own their navigation providers and DOM presentation. Their page interfaces live in `contract/`. The Client's `apply.ts` wires the providers to the tab controller and supplies common idle state, address validation and native checkpoint callbacks.

Desktop's main process creates hidden `WebContentsView` pages, authorizes their leases and enforces navigation and permission policy. All Browser pages share the persistent `persist:embedded-browser` session, separate from application and Platform sessions. It uses the runtime's Chromium User-Agent, retaining operating-system and Chromium versions while omitting application and Electron product tokens. Preload exposes scoped navigation, presentation, screenshot and reader operations. Shared declarations use the standard `/types` export with `import type`; Host and Client compile through separate tsconfig files. Desktop Browser tabs retain their Sidebar bodies; remounting a stage changes presentation without destroying its page.

A window-owned coordinator measures Browser stages and observes marked overlays, float order and layout gestures. At fractional zoom, the coordinator uses the visual viewport’s fractional dimensions so a page flush with the window edge stays visible. Main converts CSS rectangles to native content coordinates and applies ordered presentation batches together with read admission. Overlap or a layout gesture hides the native page immediately; an in-memory screenshot occupies its DOM stage until the page can be shown again. Screenshot replies are checked against the lease, URL and document epoch. Hidden pages keep their forms, scroll position and history; closing the tab drains readers and destroys its native page without clearing shared website storage.

The page refresh shortcut calls the same reload operation as the toolbar. Its tooltip and ARIA key combination follow the effective binding. Toolbar action tooltips fit above the Browser stage, first trying above the control and then beside it. They stay outside every Browser stage to preserve native page visibility during hover and keyboard focus. Desktop verifies native page focus and routes accepted shortcuts through the matching visible Browser stage and lease. Web leaves browser-reserved combinations unchanged.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Right Sidebar](../../../docs/subsystems/sidebar-right.md) — tab composition, navigation, and lifecycle.
- [Document Preview](../ui-sidebar-documentpreview/README.md) — local source, Markdown, images, HTML, and PDF rendering.
- [Sidebar Browser decision](../../../.agents/notes/implemented/feature/2026-09-16-sidebar-browser.md) — iframe behavior and controller ownership.
- [Desktop Browser decision](../../../.agents/notes/implemented/architecture/2026-12-01-native-desktop-browser-views.md) — native page ownership, presentation and persistent website sessions.

-----

<a id="model-experience"></a>
## Model Experience

None, as Browser tabs are user-facing presentation state and register no tool, prompt section, or Session event.

#### KV Cache effect

None; browsing does not enter a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The isolation policy deliberately gives up some browser compatibility:

- Many sites refuse iframe embedding or need downloads or top-level navigation withheld from the frame by the default sandbox. An HTTPS application can also block public HTTP pages as mixed content. Disabling the sandbox trades its restrictions for compatibility but does not bypass mixed-content or private-network policy. The unsandboxed frame can navigate the top-level application under browser activation rules and use downloads, modal dialogs, and input locks. It does not isolate the visited origin's cookies per Browser tab or prevent an in-frame page from choosing its own next URL.
- In Web, a popup that escapes the sandbox retains its opener and can use that chain to navigate the top-level application. Desktop handles popup creation separately.
- A later iframe load reveals that navigation occurred but not the new cross-origin URL. History API and fragment changes may remain invisible; Web Back and Forward are unavailable after the state becomes unknown.
- Browsers conceal many iframe failures for security: DNS, TLS, mixed-content, CSP, and `X-Frame-Options` failures may emit `load` or no actionable event instead of `error`. The load-failure notice is best-effort.
- Saved title and URL survive reloads and plugin unload while the tab remains in Sidebar's layout. Closing the tab removes its checkpoint. Restart restoration does not recover page memory, unsaved forms or Chromium's history stack.
- Local files are rejected and remain owned by Document Preview.
- Desktop projects share website accounts; signing out of a site affects every project. Website expiry rules still apply. A screenshot shown during overlap or a layout gesture is not interactive. Guest permissions, downloads and native popups are denied; approved HTTP(S) popup requests open Sidebar tabs. Host-address filtering is not a general private-network or DNS-rebinding firewall.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
