# Agent Note: Liveshare — sharing a DSH session with a colleague

Status: implemented

English | [中文](2026-09-13-liveshare-protocol-and-owner-surfaces.zh.md)

## Problem

A colleague following an agent Session needs the owner’s rendering and an explicit grant, not the owner’s credentials or unrestricted host access. Sharing also introduces identities that can outlive their transport in Session logs, and a plugin’s selection state can differ from whether its rows run. These distinctions constrain retained message-source and plugin-management behavior even when the sharing carrier is absent.

## Decision

The [desktop-only GUI decision](../simplification/2026-12-01-desktop-only-gui.md) retires LiveShare publication, its Relay and viewer transport, owner sign-in routes, and the sharing dialog. This note retains the original principal and generic plugin-visibility decisions that still apply; it does not advertise an installed sharing capability.

### Retained message principals

A reader’s recorded user-rpc source may contain a share-viewer principal with its share id and Relay-asserted identity triple, plus an optional display name for attribution. Credentials and avatars are never part of that principal; a display name is not an authorization key. Existing Session data and historical persistence schemas remain readable without restoring the removed sharing implementation. The [principal architecture](../architecture/2026-10-12-peer-principal-and-remote-access.md) and [persistence acknowledgement](../../../../docs/persistence-changes/2026-10-13-liveshare-share-viewer-principal.md) own the shared types and historical fields.

Only in-process admission code assigns a live Peer’s principal. Request-body identity and persisted attribution cannot widen its access. A non-owner kind without a registered policy receives no grant; the viewer page never acts as the security boundary. Any reintroduced sharing carrier must enforce its grant at the owner operation and re-check queued input after revocation, rather than rely on hidden controls or a previously recorded identity.

### Generic bundle visibility

A package declares default-hidden intent with dsh.bundle.listedByDefault: false. The manager keeps a generic manifest rule, not a client-side package-name set. Ordinary bundles are listed by default; a default-hidden bundle becomes visible when enabled, explicitly installed, or carrying a running declared row. The management inventory remains complete. A hidden card is not addressable through bundle navigation until the same listing conditions hold.

The enabled flag means selected in dsh.profile.bundles, not successfully running. Inserting rows through cordis.patch.yml can run them while the bundle is unselected. Testing enabled alone would hide a plugin the user explicitly activated; redefining enabled in the Host would change a shared contract for a presentation rule. BundleInfo.rows and the client’s row state supply the independent running answer.

## Alternatives considered

**Let the viewer page decide access.** A page can change its controls or requests; the owner operation must enforce the grant independently. Retained identity data is attribution, not a credential.

**Derive access from a display identity.** Display fields do not establish the verified provider, tenant, and subject that the admitting owner trusts.

**Test only the bundle’s enabled flag.** The row-patch activation route leaves the bundle unselected, so the card would remain hidden precisely while its plugins run.

**Redefine effective enablement in the Host.** Shared consumers need enabled to continue meaning configuration selection; presentation can use the existing row state instead.

**Keep a client-side list of hidden package names.** Each new hidden bundle would require another product-specific exception; the package manifest expresses the same intent without coupling generic management to one capability.

## Consequences

Old Session attribution survives feature removal without reviving shares, credentials, ACLs, or viewer execution. The runtime offers no LiveShare creation, renewal, publication, viewer modes, or colleague selection. Its retired plugin-method catalog is preserved as an [archived decision](../../archived/feature/2026-11-02-liveshare-plugin-method-catalog.md).

Default-hidden bundles remain deliberately undiscoverable until explicitly activated, but enabled, installed, and running remain distinct facts. Plugin-manager tests cover both configuration selection and running declared rows. Existing Session generations and persistence acknowledgements are not rewritten as part of retirement.
