# routerplus (vendored)

- Upstream: https://github.com/eccstartup/routerplus
- Upstream commit: `3b1ed6946108e006019bb028149b76246e1da891` (2026-12-22)
- Package: `typescript/src` (`routerplus` v0.1.0), copied verbatim
- License: MIT (see LICENSE)

This snapshot is used as the provider/endpoint catalog + connection resolver for
both the main process (cloud AIGC APIs) and the renderer (text model chat).

To update: copy the upstream `typescript/src/*.ts` and `typescript/src/generated/*.ts`
over this directory (keep LICENSE and this file), then update the commit above.
`vendor/routerplus` should not be edited by hand.

Remote catalog refresh (`refreshProviderCatalog`) is intentionally not enabled in
this first cut: the catalog decides where API keys are sent, so the app currently
ships a pinned snapshot. Enable it later with a validated cache/allowlist.
