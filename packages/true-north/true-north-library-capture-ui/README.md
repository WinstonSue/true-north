---
description: "Review a frozen capture from the selected desktop Browser before saving its article and bounded images to Library."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-capture-ui

English | [中文](README.zh.md)

## Summary

Review a frozen capture from the selected desktop Browser before saving its article and bounded images to Library.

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

Choose **Bookmark page** in the selected Browser toolbar to save its observed title and URL in Library. The existing record is preserved if the URL is already bookmarked. When the result is unknown, **Retry previous bookmark save** resubmits the original request, including after a tab switch.

Use the Library capture action in the selected desktop Browser toolbar. The action reads the current webpage's article through that Browser's existing login session, then opens one review page. Pages that require login or contain no readable article show a notice. Confirm the review to save the document.

The review shows a frozen source URL, capture time, complete article text, captured image count and every failed image URL with its reason. Failed images retain remote references. Confirm Save to submit the reviewed document and successful images to Library. Closing or switching the Browser does not replace this frozen review.

An unknown save result keeps the exact command identity and payload. Retry sends that same request, including after leaving and reopening the review. Discard stays disabled until its outcome is known. After opening the saved Library document, the toolbar can capture another page. If opening fails, the review lets you retry opening the saved document.

Play a video in the selected desktop Browser and choose **Capture video**. The review shows background progress, then the verified duration and file size. Choose a title and folder and confirm the save. Once downloading begins, you can pause playback or leave the page. The review can cancel an active download or discard an unsaved file.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The native root store is registered with the single main review page before toolbar consumers. It retains admitted saves independently from Browser occurrence lifetimes. Toolbar consumers are removed before their root registration during teardown.

Desktop registers the fixed Library reader. Browser owns guest authorization, selected visible admission, document generations and isolated execution. The reader fetches images identified by extraction through the same guest session, validates every redirect and actual image signatures, and applies the current Library byte and count limits. Generic captures keep cross-origin images as remote references. Credentials remain in Chromium.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Browser](../../client/ui-sidebar-browser/README.md) — native reader ownership and cancellation.
- [Library](../true-north-library/README.md) — supported extraction rules and durable document storage.

-----

<a id="model-experience"></a>
## Model Experience

None, as capture and confirmation are explicit user actions with no Agent tool, prompt or Session event.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Capture requires the native desktop reader. Web iframe pages and desktop versions without that reader cannot expose document content.
- Changing selection, reloading the URL or releasing the guest cancels pending article extraction and video source identification. A frozen article review or an admitted video download remains available.
- Review and unknown-save state survive panel remounts in the current renderer. Application restart does not restore an unsaved review; committed Library documents remain durable.
- Images that exceed limits, fail transport or fail MIME/signature checks remain remote references. The review reports these failures before confirmation.
- Video capture supports finite unencrypted MP4 and HLS with audio and video in the same MPEG-TS or fMP4 rendition. HLS requires a matching complete playlist and continuous timestamps. Live, encrypted, DASH, split-track and iframe playback are unsupported. If the source cannot be matched, reload the page and start playback before retrying.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Real Electron acceptance remains required for selected guest authentication, isolated extraction and narrow-window interaction. Focused source tests and packaged compilation do not establish those platform results.

</details>
