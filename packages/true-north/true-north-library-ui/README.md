---
description: "Organize bookmarks and captured documents from the built-in Library page. Review explicit edits and batch selections, keep uncertain submissions for exact retry, and edit AI bookmark suggestions before confirmation."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library-ui

English | [中文](README.zh.md)

## Summary

Organize bookmarks and captured documents from the built-in Library page. Review explicit edits and batch selections, keep uncertain submissions for exact retry, and edit AI bookmark suggestions before confirmation.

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

The True North client composition mounts this browser plugin beside the Library Remote API and business confirmation UI. Open Plugins in the sidebar, then choose Library. Search metadata, filter by kind or descendant folder, add URL-only bookmarks, move selected versions and read available Markdown documents. Open webpage opens the source in a new Workbench Browser tab. Native document opening and file reveal follow Host capability.

A Library record opened from a conversation shows its current details in the Workbench. Choose Edit to change the bookmark, file title or folder without leaving the conversation. The Workbench keeps its own reviewed draft and refreshes the record after saving.

The page discovers managed Markdown on entry, on refresh and when the window regains focus. Indexing failures remain separate from reviewed or uncertain commands.

Filter by **Videos** to find captured MP4s. Use **Play video** to open a local video in the default player, or reveal its file in the file manager. Removing a video entry retains its file.

This plugin has no configuration fields. English and Chinese dictionaries own all product copy. Shared confirmation uses the same bookmark field editor; only its outer confirmation action applies the suggestion.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Resource links verify the current entity before locating its folder or kind and highlighting its row. Navigation preserves unresolved forms and commands. Linking a local document reads registered options and retains both reviewed record versions.

Framework resources stream committed metadata. A renderer-owned store retains reviewed revisions and exact pending commands across main-entry remounts. An uncertain response keeps the submitted values immutable until retry establishes an outcome. Conflicts require an explicit reload before another decision. Folder deletion and document removal describe retained physical files before submission.

The Markdown reader displays validated local images through the native document API. It reports image read, decoding and limit failures beside the text. Changing or closing the document cancels its read and releases its Blob URLs; changed content requires a whole-document reload.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Library storage](../true-north-library/README.md)
- [Business confirmation](../true-north-business/README.md)
- [Business Workflow](../true-north-workflow/README.md)

-----

<a id="model-experience"></a>
## Model Experience

None, as this package registers no Agent tools, prompts, Skills or Session events.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Drafts survive main-entry remounts within the client runtime; they are not persisted after the client process exits.
- The page submits URL-only bookmarks. Authenticated extraction and capture controls belong to the browser integration.
- Markdown preview has a configured byte limit. Native opening is unavailable when the serving Host lacks local application support.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
