/**
 * portal.js
 *
 * Establishes the connection to a cloud-hosted ArcGIS Enterprise portal using the
 * ArcGIS Maps SDK for JavaScript (the JS surface of the ArcGIS Enterprise SDK).
 *
 * The connection is intentionally decoupled from any specific map: we configure the
 * portal endpoint and authenticate, then verify reachability against the portal's
 * REST self endpoint. A WebMap is only loaded later, if/when an itemId is bound.
 *
 * Two auth modes, in priority order:
 *   1. Token  - a token supplied by Appian (from a Connected System / Integration).
 *               Preferred: secrets stay server-side; the browser never sees credentials.
 *   2. OAuth  - in-browser OAuth 2.0 against a registered portal app (appId).
 *               Fallback for interactive/POC use.
 */

import esriConfig from "@arcgis/core/config.js";
import esriId from "@arcgis/core/identity/IdentityManager.js";
import OAuthInfo from "@arcgis/core/identity/OAuthInfo.js";
import Portal from "@arcgis/core/portal/Portal.js";
import { getDevRewriter } from "./devProxy.js";

/** Normalize a portal base URL to its sharing/rest endpoint. */
function sharingRestUrl(portalUrl) {
  const base = portalUrl.replace(/\/+$/, "");
  return base.endsWith("/sharing/rest") ? base : `${base}/sharing/rest`;
}

// A single esriConfig request interceptor handles BOTH the dev URL rewrite and token
// injection, because ArcGIS runs only the first interceptor whose urls match a request.
// It's installed once; `activeToken` is updated on every connect() so token refreshes
// from Appian take effect without re-registering interceptors.
let interceptorInstalled = false;
let activeToken = null;

function installRequestInterceptor(rewrite) {
  if (interceptorInstalled) return;
  esriConfig.request.interceptors.push({
    before(params) {
      // 1) Dev-only: rewrite absolute real-host URLs to the local proxy origin. No-op in prod.
      if (rewrite) rewrite(params);
      // 2) Attach the current token to portal/server requests (never to third-party hosts).
      //    Compare against the live portal origin so a portalUrl change is respected.
      if (activeToken && params.url) {
        const portalOrigin = new URL(esriConfig.portalUrl).origin;
        if (params.url.startsWith(portalOrigin)) {
          const opts = params.requestOptions;
          opts.query = opts.query || {};
          if (!opts.query.token) {
            opts.query.token = activeToken;
          }
        }
      }
    },
  });
  interceptorInstalled = true;
}

/**
 * Configure the SDK to point at the given ArcGIS Enterprise portal and register
 * credentials. Does NOT load any map.
 *
 * @param {object} cfg
 * @param {string} cfg.portalUrl  Base portal URL (e.g. https://gis.kce.com/portal)
 * @param {string} [cfg.token]    Access token supplied by Appian (preferred)
 * @param {string} [cfg.appId]    OAuth app id for in-browser fallback
 * @returns {Promise<{portal: Portal, mode: 'token'|'oauth'|'anonymous'}>}
 */
export async function connect({ portalUrl, token, appId }) {
  if (!portalUrl) {
    throw new Error("portalUrl is required to connect to ArcGIS Enterprise");
  }

  // Route the SDK's default portal to the Enterprise instance. This is what makes
  // itemId lookups, basemaps and self() resolve against KCE's portal rather than
  // ArcGIS Online.
  esriConfig.portalUrl = portalUrl.replace(/\/+$/, "");

  const restUrl = sharingRestUrl(portalUrl);
  const rewrite = getDevRewriter(); // dev-only URL rewriter, or null in prod
  activeToken = token || null; // picked up by the interceptor; supports token refresh
  let mode = "anonymous";

  if (token) {
    // Token auth for embedding. useIdentity = false disables IdentityManager's interactive
    // sign-in entirely — critical when the org authenticates via SSO: the ArcGIS login
    // popup cannot complete a SAML/SSO flow inside the component iframe, and it shouldn't
    // have to. The token already authenticates us; a bad/expired token now surfaces as a
    // 403 error instead of a login prompt. The token itself is attached by the shared
    // interceptor (installed below), which covers WebMap operational layers referenced by
    // absolute URL — the case a single registerToken() misses and that triggers the prompt.
    esriConfig.request.useIdentity = false;
    installRequestInterceptor(rewrite);
    mode = "token";
  } else if (rewrite) {
    // No token, but still in dev: install the interceptor for the URL rewrite only.
    installRequestInterceptor(rewrite);
  }

  if (appId && !token) {
    // In-browser OAuth 2.0 against the portal. The user is prompted by the portal,
    // and the SDK manages the resulting credential.
    const info = new OAuthInfo({
      appId,
      portalUrl: esriConfig.portalUrl,
      // Redirect-based flow keeps it usable inside Appian's component iframe.
      popup: false,
      flowType: "authorization-code",
    });
    esriId.registerOAuthInfos([info]);
    // checkSignInStatus throws if not signed in; getCredential triggers the flow.
    await esriId.checkSignInStatus(restUrl).catch(() => esriId.getCredential(restUrl));
    mode = "oauth";
  }

  // Verify the connection independently of any map by loading portal /self.
  const portal = new Portal({ url: esriConfig.portalUrl });
  await portal.load();

  return { portal, mode };
}

/**
 * Lightweight reachability/auth probe used to surface connectionStatus back to
 * Appian before any map is bound.
 *
 * @returns {Promise<'connected'|'unauthorized'|`error:${string}`>}
 */
export async function probe(cfg) {
  try {
    const { portal } = await connect(cfg);
    // A loaded portal with a user (token/oauth) or anonymous access both count as
    // "connected"; the distinction is left to Appian via the auth mode.
    return portal.loaded ? "connected" : "error:portal-not-loaded";
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/401|403|token|credential|sign/i.test(msg)) {
      return "unauthorized";
    }
    return `error:${msg}`;
  }
}
