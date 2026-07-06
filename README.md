# appian-gis-poc

Proof-of-concept that ports the **ArcGIS Maps SDK for JavaScript** (the browser/JS
surface of the [ArcGIS Enterprise SDK](https://developers.arcgis.com/enterprise-sdk/))
into the **[Appian Component SDK / UI SDK](https://docs.appian.com/suite/help/26.5/component-plugins.html)**,
exposing WebMaps from KCE's **cloud-hosted ArcGIS Enterprise** portal as an interactive
Appian component.

The integration is built **connection-first**: the component connects to a configurable
portal and is fully functional with **no specific map linked**. A WebMap is bound later,
at design time in Appian, by setting the optional `itemId` parameter.

> Status: scaffold / POC. Code is reviewed and understood — not "Claude wrote it".
> Nothing here is deployed; deployment to any Appian environment is a separate,
> approval-gated (Tier 3) step.

## How the pieces fit

```
Appian interface (SAIL)
   │  passes portalUrl + token (+ optional itemId)
   ▼
arcgisEnterpriseMap component  ──►  src/appian/bridge.js   (Appian.Component client API)
   │                                src/arcgis/portal.js   (connect + auth to Enterprise)
   │                                src/arcgis/mapController.js (MapView / WebMap)
   ▼
ArcGIS Maps SDK for JavaScript (@arcgis/core)  ──►  KCE ArcGIS Enterprise portal
```

The **connection** (portal URL + token/OAuth) is established independently of any map.
`connectionStatus` is written back to Appian so the portal link can be validated before
a WebMap is ever chosen.

## Project layout

| Path | Purpose |
|------|---------|
| `appian-component-plugin.xml` | Plugin **manifest** — declares the `arcgisEnterpriseMapDisplayField` component and its parameters (connection inputs, optional `itemId`, interactive outputs). Friendly labels live in the i18n bundle, not here. |
| `src/arcgisEnterpriseMapDisplayField_en_US.properties` | **Internationalization bundle** — friendly names/descriptions for the component and parameters; copied into the component version folder at build. |
| `src/index.js` | Entry point: wires Appian parameters → portal connection → map render → outputs. |
| `src/index.html` | Component shell; loads the Appian client SDK (`APPIAN_JS_SDK_URI`). |
| `src/appian/bridge.js` | Wrapper over the `Appian.Component` JavaScript API (with a local-dev fallback). |
| `src/arcgis/portal.js` | Connects/authenticates to ArcGIS Enterprise. **No map required.** |
| `src/arcgis/mapController.js` | MapView lifecycle; bound WebMap **or** map-less basemap view. |
| `src/styles/map.css` | Fills the Appian component iframe; pulls in the ArcGIS theme. |
| `webpack.config.js` | Bundles `@arcgis/core` + component into `dist/`. |
| `scripts/package.js` | Zips `dist/` into a deployable Appian plugin. |
| `connections/` | Appian Connected System + Integration **templates** for the portal connection, and an example SAIL usage with no map bound. |

## The "connection without a linked map"

There are two layers, both map-agnostic:

1. **Appian side** (`connections/`) — a **Connected System** (OAuth 2.0 client
   credentials to the portal) and an **Integration** that mints the access token.
   These reference the portal only, never a WebMap.
2. **Component side** (`appian-component-plugin.xml` + `src/arcgis/portal.js`) — the
   `portalUrl` / `token` / `appId` parameters drive `connect()`, which points the SDK
   at the Enterprise portal and verifies it via `portals/self`. `itemId` is optional;
   when blank the component renders a connected basemap view.

## Prerequisites

- Node.js ≥ 18
- Access to KCE's ArcGIS Enterprise portal and a registered OAuth app (for tokens)
- An Appian environment to deploy/test the component (deployment is approval-gated)

## Build & package

> Dependencies are declared in `package.json` and resolve from the **official npm
> registry**. `@arcgis/core` is Esri's official package. Review before installing.

```bash
npm install          # install dependencies (run yourself; not done by the scaffold)
npm run serve        # local dev server at http://localhost:8080 (uses dev-fallback values)
npm run build        # bundle into dist/
npm run package      # produce appian-gis-poc-1.0.1.zip (deployable plugin)
npm run validate     # offline structural check of the zip against Appian's package/manifest rules
```

`npm run validate` replicates the checks Appian's deployer runs at upload time (manifest
schema shape, zip layout, i18n bundle) so packaging mistakes are caught **before**
submitting the plugin for approval — the "A rule-name must be specified" deploy error was
this class of defect. It also accepts `--dir dist` or `--manifest <file>`.

### Local dev without Appian

Step-by-step (with a troubleshooting table for every error you might hit) is in
**[`LOCAL_DEV.md`](LOCAL_DEV.md)**. In brief:

`npm run serve` runs the component outside Appian. `src/appian/bridge.js` falls back to
reading parameters from the query string.

**CORS:** ArcGIS Enterprise only returns CORS headers for origins on its allow-list, so
calling the portal directly from `http://localhost:8080` is blocked by the browser
(`Access-Control-Allow-Origin missing`, even with a 200 status). Two options:

- **Portal allow-list (also required for the deployed component):** a GIS admin adds
  `http://localhost:8080` and the Appian Dynamic Content URL to
  *Portal → Organization → Settings → Security → Allow origins*. This is a **Tier 3**
  change on shared ArcGIS Enterprise infrastructure.
- **Dev proxy (no portal change):** point the dev server at the portal and hit it via
  `localhost` so requests are same-origin:

  ```powershell
  $env:ARCGIS_PORTAL_TARGET = "https://<portal-host>"   # no /portal suffix
  npm run serve
  ```
  The dev server runs over HTTPS (the ArcGIS SDK forces portal calls onto https).
  Accept the one-time self-signed-cert warning at `https://localhost:8080`, then load
  (note `portalUrl` points at the local proxy path, over https):
  ```
  https://localhost:8080/?portalUrl=https://localhost:8080/portal&token=<dev-token>
  ```
  The proxy forwards the portal REST context (`/portal`) and the federated GIS/hosting
  server contexts (`/server`, `/hosting`) — where a WebMap's operational and Hosted
  feature layers live. The hosting server's web-adaptor name is deployment-specific; if a
  layer 404s at `https://localhost:8080/<some-context>/rest/...`, add `<some-context>` to
  the proxy `context` array. Because layers are stored as absolute URLs to the real host,
  a dev-only interceptor (`src/arcgis/devProxy.js`) rewrites that origin to the `localhost`
  proxy so secured items render locally. Both the proxy and the rewrite are inert in
  production builds. If a hosting server is on a *different host* than
  `ARCGIS_PORTAL_TARGET`, add its origin to the rewrite too.

(Leave `itemId` off to exercise the no-map-linked path. Use a short-lived dev token; do
not commit it. The proxy is dev-only — the deployed component still needs the portal
allow-list entry above.)

## Deploying to Appian (Tier 3 — approval required)

Work through **[`connections/pre-deployment-checklist.md`](connections/pre-deployment-checklist.md)** —
it consolidates the production requirements (per-server CORS allowed-origins, the token
service-identity + content sharing, Dynamic Content URL lookup, packaging) that the local
dev proxy papers over. In short:

1. `npm run build && npm run package`
2. In Appian: **Admin Console → Plug-ins → Upload** the generated zip (or, on a
   self-managed instance, drop it in `<APPIAN_HOME>/_admin/plugins/`).
3. Configure the Connected System + Integration from `connections/`.
4. Add the component to an interface — see `connections/example-usage.sail`.

## Security notes

- Tokens/secrets are **never** hardcoded. Production tokens come from the Appian
  Connected System (encrypted, server-side) and are passed in as the `token` parameter.
- OAuth `appId` in-browser flow is a POC fallback only.
- `.gitignore` blocks `.env`, `*secret*`, `*.pem`, `*.key`, etc.

## References

- [Appian Component Plugins (UI SDK)](https://docs.appian.com/suite/help/26.5/component-plugins.html)
- [Appian "Develop a Google Maps Component" tutorial](https://docs.appian.com/suite/help/26.5/develop-first-component.html)
- [ArcGIS Maps SDK for JavaScript](https://developers.arcgis.com/javascript/latest/)
- [ArcGIS Enterprise SDK](https://developers.arcgis.com/enterprise-sdk/)
- [`arcgis-map` component reference](https://developers.arcgis.com/javascript/latest/references/map-components/components/arcgis-map/)
