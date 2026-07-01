# Local Dev Setup — ArcGIS Enterprise Map component

How to run the component on your machine against the real ArcGIS Enterprise portal,
without deploying to Appian. This reproduces the working local setup so a new developer
doesn't have to re-derive it.

> Local dev talks to the portal through a **dev-only proxy** (CORS workaround). None of
> this exists in production — see `connections/pre-deployment-checklist.md` for that.

## Prerequisites

- [ ] Node.js ≥ 18
- [ ] Network access to the portal host (VPN if required — the **Node** dev-server process
      must reach it, not just your browser).
- [ ] A **developer-credentials access token** minted on the Enterprise portal
      (Portal → Content → *your* Developer Credentials item → generate token). Dev/testing
      only — never commit it or ship it.

## Steps

1. **Install dependencies** (official npm registry; `@arcgis/core` is Esri's package):
   ```powershell
   npm install
   ```

2. **Set the proxy target** — the bare portal origin, **no** `/portal` suffix, **no**
   trailing slash. Must be set in the **same terminal** that runs the dev server
   (`$env:` is per-session; `setx` only affects *future* sessions):
   ```powershell
   $env:ARCGIS_PORTAL_TARGET = "https://<portal-host>"
   ```

3. **Start the dev server:**
   ```powershell
   npm run serve
   ```
   Confirm the startup log shows:
   ```
   [dev] ArcGIS proxy ON: /portal -> https://<portal-host>  (load with portalUrl=https://localhost:8080/portal)
   ```
   If it says **OFF**, the env var wasn't seen (step 2 — wrong terminal).

4. **Accept the self-signed cert** — browse to **`https://localhost:8080`** once and click
   through the browser warning (Advanced → Proceed). Required, or the proxied API calls
   fail silently as "NetworkError". The dev server is https because the ArcGIS SDK forces
   portal calls onto https.

5. **Load the component** over https, with `portalUrl` pointing at the **proxy path** and a
   dev token:
   ```
   https://localhost:8080/?portalUrl=https://localhost:8080/portal&token=<dev-token>
   ```
   - Leave `itemId` off first → connection-only basemap view; confirm it renders.
   - Add `&itemId=<webmap-id>` to load a real WebMap.

## Troubleshooting (the errors we actually hit, and the fix)

| Symptom | Cause | Fix |
|---|---|---|
| `CORS ... Access-Control-Allow-Origin missing`, host = **real portal** | `portalUrl` still points at the real host, or `ARCGIS_PORTAL_TARGET` not set (log says OFF) | Point `portalUrl` at `https://localhost:8080/portal`; set env var in the serve terminal |
| `CORS request did not succeed`, host = **`https://localhost:8080`**, status null | SDK upgraded to https but dev server was http / cert not accepted | Dev server runs https (already configured); accept the cert at `https://localhost:8080` |
| `NetworkError when attempting to fetch resource` | Node proxy rejects the portal's internal/self-signed cert | `secure:false` on the proxy (already set); if it persists, check the serve terminal for `ECONNREFUSED`/DNS → VPN/network |
| Login/SSO dialog appears | SDK challenged an un-credentialed secured request | Token auth disables interactive identity (already set); verify the `token` param is valid and not expired |
| `FeatureLayer #load() Failed` + **404** at `https://localhost:8080/<ctx>/rest/...` | The layer's server context path isn't forwarded by the proxy | Add `<ctx>` (e.g. `/hosting`, `/image`) to `context` in `webpack.config.js` → restart serve |
| 404/CORS at a host that is **not** `localhost:8080` after rewrite | That server is on a different host than `ARCGIS_PORTAL_TARGET` | Add its origin to the rewrite in `src/arcgis/devProxy.js` |
| `error:...` in `connectionStatus`, nothing renders | Token invalid/expired, or item not shared with your user | Re-mint the token; confirm you can open the item in the portal UI |
| `Loading chunk ... failed` (often `symbolUtils`), cascading `FeatureLayer #load() Failed` / `LayerViewManager` errors | Stale async chunk from a prior build still referenced by the open page | Hard-reload the browser (Ctrl+Shift+R). If it persists after a rebuild, `npm run clean` then restart serve. (Chunk naming is fixed in `webpack.config.js`; this is now almost always a stale cache.) |

> After changing `webpack.config.js` or any `src/` file that isn't hot-reloaded cleanly,
> **restart `npm run serve`**.

## Notes

- The proxy currently forwards `/portal`, `/server`, `/hosting`. Add any other web-adaptor
  context paths your deployment uses.
- `secure:false`, the self-signed https cert, the URL rewrite, and the token-in-URL are
  **dev conveniences only** and are absent from production builds.
