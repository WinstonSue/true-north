# Agent Note: Bind one concrete Web address

Status: implemented

English | [中文](2026-09-19-concrete-web-bind-address.zh.md)

## Problem

The Web listener accepted `127.0.0.1` or `0.0.0.0`. A wildcard bind exposed every interface of the machine, so the bundle sampled the LAN IPv4 addresses at bind time into a `webRuntime` service and appended them to `trustedHosts`, granting authorities for interfaces the operator never named and mixing inferred reachability into configured trust. A container or workstation that should expose exactly one address had no way to say so, IPv6 addresses were not accepted at all, and a browser dialing the exposed address sent it as `Host` only to be refused unless the sampled list happened to contain it.

## Decision

`webserver.config.host` accepts one concrete IPv4 or IPv6 address literal, loopback by default; the unspecified address in every spelling (`0.0.0.0`, `::`, `::ffff:0.0.0.0`, and their expansions) is rejected when the config loads. An IPv6 `%zone` is kept for `listen`; classification through the exported `isWildcardHost` and `isLoopbackHost` reads the address alone.

The browser Host/Origin fence accepts the listener's own bind IP literal as `Host` on any port, independently of `trustedHosts` and ignoring the zone. A browser dialing that literal presents it as `Host`, the literal is no rebinding target, and the Origin and cross-site checks still apply. DNS names resolving to the address, other interfaces, and proxy authorities still require an explicit `trustedHosts` entry in Connection's configuration. Connection reads the listener address directly from WebServer without sampling LAN interfaces.

Desktop requires `127.0.0.1`, the address Electron dials. Its required `desktop-auth` entry rejects any other listener address, and a bind failure fails startup. Generic WebServer and Connection compositions retain concrete IPv4 and IPv6 listeners without providing a standalone browser application.

## Alternatives considered

**Keep sampling LAN addresses into `trustedHosts`.** Rejected: the listener already owns the concrete bind address. Sampling grants authorities for other interfaces and mixes inferred reachability with configured trust; direct bind-IP acceptance preserves that distinction without another runtime service.

**Accept the bind IP only on the bound port.** Rejected: a port-less `trustedHosts` entry already matches any port, a proxy on the same address may listen elsewhere, and the port adds nothing to the rebinding defense the Host check provides.

**Keep `0.0.0.0` with a warning.** Rejected: binding every interface exposes remote code execution to every network the machine joins, and the operator can name each address that should be exposed.

## Consequences

An operator composing WebServer exposes exactly the interface named by `host` and reaches the listener through that literal without further configuration; every other remote authority is a `trustedHosts` decision. Compositions that bind `0.0.0.0` fail at load with a message naming the rejected spelling. Desktop's listener remains local to the application.

The [native HTTPS listener decision](2026-09-23-native-https-web-listener.md) owns TLS configuration; bind-address validation and authority admission apply independently of transport encryption.

## Testing

`packages/host/webserver/tests/webserver.spec.ts` classifies wildcard and loopback spellings and rejects wildcard config. `packages/client/connection/tests/api-request-trust.host.spec.ts` and `packages/client/connection/tests/node-half.host.spec.ts` admit the bind literal on any port without admitting other authorities. `packages/bundle/desktop-app/tests/desktop-auth.spec.ts` rejects listener addresses the Electron carrier cannot reach.
