# Agent Note: Native Desktop browser pages

Status: implemented

English | [中文](2026-12-01-native-desktop-browser-views.zh.md)

## Problem

A Desktop Browser page must retain forms, scroll position and Chromium history while its Sidebar stage changes position or visibility. Its lifetime must belong to its tab occurrence rather than a DOM attachment. A native page also needs explicit coordination with menus, dialogs, floating panes and layout gestures, because DOM stacking cannot cover a native view.

Website accounts are application-level browsing state. Requiring separate logins per project and discarding them at application exit conflicts with the selected shared, persistent browsing behavior.

## Decision

Desktop main creates one hidden `WebContentsView` per approved browser lease. Navigation observations, permissions, native input and destruction stay with that lease. The renderer receives ordered navigation snapshots and sends only fixed navigation, presentation, capture and reader operations. It cannot supply scripts, Electron objects, partitions or native target identifiers. The main application window does not enable the webview tag.

All pages use one `persist:embedded-browser` Session inside the application's own user-data directory. Cookie expiry remains site-owned. Closing pages does not clear website storage. Application and Platform authentication use separate Sessions. Existing temporary partitions are not copied into the persistent account. Saved tab addresses and titles keep their current format and explicit restoration behavior.

A Browser-owned coordinator belongs to the client plugin's window lifetime. It measures all committed stages and observes explicit overlay and gesture markers. One presentation batch carries a revision, native page rectangles, visibility, occlusion, interaction blocking, order and the active lease. Main validates the owner and leases, converts CSS pixels using the owner's zoom factor, clips rectangles to the content area and applies read admission from the same presentation facts. Geometry updates do not depend on an occlusion transition.

Native pages hide before an occlusion screenshot is requested. A screenshot is an in-memory, noninteractive placeholder; it never controls visibility. Lease, URL, epoch and request-generation checks discard obsolete replies. Capture failure leaves a valid previous image or the stage background. Hiding a focused page returns focus to its owner; showing it does not request focus. Higher-priority Platform and update views remain above Browser pages and block their input and readers.

The Sidebar retains its existing body and Session-reference ownership. Stage unmounting only withdraws presentation. Occurrence cancellation and plugin or owner termination stop admission, cancel reads and captures, remove input routes, drain readers, detach the native view and close its WebContents. Native destruction is awaited. Accepted video downloads keep their independent application-owned lifetime and website Session.

Native shortcuts identify the visible Browser stage by its lease through the existing `frameName` transport field. The shortcut package does not import Browser types, preserving dependency direction. Main checks actual native focus; preload and the client reject detached or hidden stages and stale shortcut revisions.

The runtime's Chromium User-Agent excludes application and Electron product tokens while retaining the actual platform and engine versions. This is separate from the choice of native carrier. Session permissions, downloads, HTTP authentication prompts, privileged schemes and application Host requests retain their existing restrictions; approved HTTP(S) popup requests without POST bodies open new Sidebar tabs.

Only the authenticated primary application top frame can acquire a lease. Main fixes native preferences: sandbox, context isolation and Web security stay enabled; Node integration, guest preloads, nested webviews, plugins, insecure content, dialogs and drag navigation are excluded. Website Sessions do not register the application protocol or inherit authenticated Host forwarding. Native page management exposes no automation provider or debugging endpoint; future automation requires an authenticated, target-scoped broker.

This decision supersedes the carrier and storage choices in the [retained webview record](../../archived/feature/2026-09-20-desktop-browser-webview.md). The [Sidebar retention decision](2026-09-20-sidebar-retained-tab-layout.md) continues to own stable tab layout and Session references.

## Alternatives considered

**Retain a DOM webview.** Stable ancestors avoid disconnection, but page ownership and creation still depend on the embedded tag. Native ownership supports explicit creation, focus and teardown while preserving the same Sidebar stage model.

**Reuse one native page for every tab.** Navigation would replace other tabs' page memory and history. Shared website storage does not imply shared page instances.

**Keep temporary or project-specific sessions.** These policies require repeated logins or separate website accounts across projects. The selected product behavior is one persistent website account within the application; project isolation is deliberately given up.

**Raise native pages above DOM overlays.** A CSS z-index cannot place a menu above a native child view. Hiding the intersecting page and rendering a screenshot keeps existing menu, dialog and float behavior without moving them into another native rendering system.

**Copy the old single-stage controller unchanged.** One active tab, rectangle and occlusion flag cannot represent several docked or floating pages. Per-lease presentation and a window-owned observer share overlay observation across independent pages.

## Consequences

The application owns geometry synchronization and screenshot invalidation in addition to native page lifetime. Overlay owners publish a stable marker on their actual panel; layout owners mark active gestures and return animations. Observers, window listeners and callbacks have explicit disposers. No fixed-delay retry or permanent frame loop establishes correctness.

Hidden pages retain memory and may continue network activity. There is no idle eviction policy. Website sign-out affects every project, and a still-valid persistent login may survive application restart. Website permissions and native popup support are separate capabilities.

Native view alignment, focus, overlap and storage survival require real Electron verification. Unit observations of the bridge or an iframe cannot establish those results. The upgrade steps are in the [Desktop Browser session guide](../../../../docs/upgrade-guide/v0.2.2-rc.2/desktop-browser-session/guide.md).
