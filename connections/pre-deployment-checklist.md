# Pre-Deployment Checklist — ArcGIS Enterprise Map component

Everything the **deployed** Appian component needs to talk to KCE's ArcGIS Enterprise
portal. Most items are **Tier 3** changes on shared ArcGIS Enterprise / Appian
infrastructure — they require the owning admin and change approval. Nothing here is done
by the repo or by local dev.

> **Why this exists:** local `npm run serve` uses a dev proxy (URL rewrite, `secure:false`,
> `/portal` + `/server` + `/hosting` forwarding, an https localhost cert). **None of that
> exists in production.** In the deployed component the browser calls the portal and its
> federated servers at their *real* origins directly — so each of those origins must be
> configured to accept requests from Appian. The items below are what replace the dev
> plumbing.

---

## 1. Find the Appian Dynamic Content URL (you need this value for step 2)

Component plugins render in an iframe served from Appian's **Dynamic Content URL**, a
different origin than the main Appian site. Get the exact value — do not guess it:

- **Appian Cloud:** Admin Console → **Dynamic Content URL** (typically a `*.appiancloud-dynamic.com`
  host). Record the full origin, e.g. `https://<tenant>.appiancloud-dynamic.com`.
- **Self-managed:** the value configured for `conf.suite.DYNAMIC_CONTENT_URL`.

> This origin — **not** the main Appian URL — is what ArcGIS sees in the `Origin` header.

- [ ] Dynamic Content URL origin recorded: `__________________________`

---

## 2. Add CORS allowed-origins on EVERY ArcGIS server the maps touch (Tier 3 — GIS admin)

CORS is enforced per-server. During local debugging we saw requests span **three** context
paths/servers; each server that hosts map content must allow the Appian origin, or the
browser blocks the response (200 status, missing `Access-Control-Allow-Origin`).

Add the **Dynamic Content URL origin** (from step 1) to the allowed-origins list on:

- [ ] **Portal** — Portal home → Organization → Settings → **Security → Allow origins**
      (REST: `POST /portal/sharing/rest/portals/self/update` with `allowedOrigins`).
- [ ] **Federated GIS server** (`/server`) — ArcGIS Server Admin → **system/handlers/rest/servicesdirectory**
      / server CORS `allowedOrigins` property.
- [ ] **Hosting server** (`/hosting` in this deployment) — same server-level CORS setting.
- [ ] **Any other server** that publishes layers used by the WebMaps (image, geometry,
      geocode/print utility services referenced by the maps).

> Tip: after deploying, if a specific layer fails, read the failing request's host in the
> browser network pane — that host's allowed-origins list is the one missing the entry.

---

## 3. Authentication — token from a service identity, never interactive SSO (Tier 3)

The org authenticates users via SSO, but the **embedded component must not** perform an
interactive login (the SDK's sign-in dialog can't complete a SAML/SSO flow in an iframe,
and `useIdentity` is disabled in the component for exactly this reason). Instead, Appian
supplies a token server-side:

- [ ] **Connected System** created (`connections/arcgis-enterprise.connectedSystem.json`),
      OAuth 2.0 **client-credentials** ("app login") against the portal.
- [ ] **OAuth app registered** on the portal; client id + secret stored in Appian's
      **encrypted** Connected System fields (never in the repo).
- [ ] **Integration** created (`connections/get-arcgis-token.integration.json`) that mints
      the token and exposes it to interface rules.
- [ ] **Content sharing:** the maps AND all their operational/Hosted layers are shared with
      the identity the token represents.
      - App/client-credentials token authenticates *as the app*, not a named user — it can
        only read items shared with the app or the org. **A map private to an individual
        will 403.** Share the maps/layers with the app (or a dedicated GIS service account)
        the Connected System authenticates as.
- [ ] Token lifetime / refresh confirmed: Appian refreshes the token before expiry; the
      component reads the latest token on each parameter update.

> Developer-credentials tokens are for **local testing only** — do not ship them.

---

## 4. Package & deploy the plugin (Tier 3 — deploy is approval-gated)

- [ ] `npm run build && npm run package` → `appian-gis-poc-<version>.zip`.
- [ ] `npm run validate` passes — offline check of the zip against Appian's manifest/package
      rules (same class of checks the Admin Console upload runs). Do this **before**
      submitting the zip to Appian for approval.
- [ ] Reviewed & understood (AI-assisted code still requires human review before merge/deploy).
- [ ] Upload via **Appian Admin Console → Plug-ins** (or drop into
      `<APPIAN_HOME>/_admin/plugins/` on self-managed), per your change process.
- [ ] Plug-in shows as loaded (Admin → Plug-ins; check `tomcat-stdOut.log` if not).

---

## 5. Wire the component in an interface (no map bound to start)

- [ ] Add `com_keycaptureenergy_maps_arcgisEnterpriseMapDisplayField(...)` to an interface
      (see `connections/example-usage.sail`).
- [ ] Pass `portalUrl` (real portal, e.g. `https://<portal-host>/portal`) and `token`
      from the Integration. Leave `itemId` empty first — confirm `connectionStatus`
      returns `connected` before binding any WebMap.
- [ ] Bind a real `itemId` once the connection is verified; confirm layers render with no
      login prompt and no CORS/404s in the browser console.

---

## Production vs. local-dev — what does NOT carry over

| Concern | Local dev (`npm run serve`) | Production (deployed) |
|---|---|---|
| CORS | dev proxy forwards `/portal` `/server` `/hosting` | **allowed-origins on each server** (step 2) |
| Absolute layer URLs | `devProxy.js` rewrites origin → localhost | used as-is against real hosts |
| TLS to portal | `secure:false` skips cert check | real, trusted certs |
| Scheme | https localhost self-signed cert | https everywhere |
| Auth token | developer-credentials token in URL | Connected System token (step 3) |

If it worked locally but fails once deployed, the cause is almost always a **missing
allowed-origins entry (step 2)** or **content not shared with the token identity (step 3)**.
