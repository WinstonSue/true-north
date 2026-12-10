---
description: "Organize bookmarks and local Markdown documents in nested folders. Preserve reviewed metadata, detect stale edits and retry interrupted captures without duplicating files or records."
kind: package-reference
---

# @deepseek-ai/dsh-true-north-library

English | [中文](README.zh.md)

## Summary

Organize bookmarks and local Markdown documents in nested folders. Preserve reviewed metadata, detect stale edits and retry interrupted captures without duplicating files or records.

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

The True North composition mounts this service with independent absolute `databasePath` and `documentsPath` values. URL-only saves keep existing bookmark metadata. Folders include their descendants when filtering; removing a folder moves its contents to Unfiled. Batch mutations check every selected revision before writing. Document removal keeps its files on disk.

`maxBatchItems` defaults to 10000, `maxDocumentBytes` to 5242880, `maxCaptureBytes` to 20971520 and `maxCaptureAssets` to 100. Markdown has its own byte limit; the capture limit includes decoded images. `nativeOpen` defaults to the Host platform capability and can disable local opening. The [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-true-north-library) owns accepted fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One service owns SQLite, serializes operations and commits records, retry receipts and source events together. Captures first prepare a durable intent, local image assets and Markdown; indexing recovers prepared artifacts after interruption. Successful retries keep existing files and user edits. Disposal stops streams, drains admitted work and closes storage.

The Desktop Host verifies the size and digest of a reviewed video and publishes the complete MP4 and its import intent together under `documentsPath`. SQLite records the video and receipt after publication. Startup recovers complete confirmed imports and honors deleted identities. `maxVideoBytes` limits a complete video independently of article capture and defaults to 2147483648.

Indexing discovers manually added `.md` files recursively without following symlinks. Each canonical path is registered once, including deleted identities; file changes do not overwrite reviewed titles or folders. Missing files remain visible. Damaged captures are reported and isolated. Open and reveal accept stored document identities and resolve files inside `documentsPath`.

Bookmarks can explicitly link or unlink a registered local document. Linking checks both reviewed revisions and accepts no arbitrary path. URL-only saves and ordinary metadata edits preserve the existing association; linked bookmarks can preview, open or reveal the artifact.

Document image reads require the current record revision and the hash of the exact opened Markdown. Only authored relative raster images inside that article directory are returned; captured images also require their durable asset declaration and matching SHA. Symlinks, traversal, unsupported media and oversized files return visible failures. The existing capture byte and image-count limits bound each response, with explicit omissions.

The `./extraction` entry uses dedicated rules for Zhihu questions, answers and Daily stories. Other HTTP(S) pages use a read-only article, main content or body extraction. Known Zhihu login URLs return blocked before DOM evaluation. The browser owner supplies read-only evaluation and authenticated image bytes from the source origin for generic captures. Accepted JPEG, PNG, WebP, GIF and AVIF values require matching MIME headers, file signatures, canonical base64 and an extracted image URL. Missing downloads keep their remote references. Browser readers share the Node-independent byte-signature check through `isLibraryCaptureImage` on the same entry.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Library page](../true-north-library-ui/README.md)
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

- The service opens a fresh product database and does not import former True North databases. It rejects unsupported SQLite schema versions.
- Extraction has no generic website fallback. Authenticated browser access and image downloading belong to the browser owner; the service performs no network requests.
- Metadata deletion keeps physical files. Canonical path identity means a manually moved Markdown file is a separate document.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
