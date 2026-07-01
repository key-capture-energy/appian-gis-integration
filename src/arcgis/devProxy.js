/**
 * devProxy.js
 *
 * DEV-ONLY. When serving through webpack-dev-server's proxy, the portal itself is reached
 * via https://localhost:8080/portal, but a WebMap's operational layers are stored as
 * ABSOLUTE URLs pointing at the real portal/hosting server (e.g.
 * https://gis.example.com/server/rest/...). The browser would send those straight to the
 * real host and hit CORS again.
 *
 * getDevRewriter() returns a function that rewrites the real target origin to the local
 * proxy origin, so /portal and /server requests all flow through the dev proxy and stay
 * same-origin. It returns null in production (ARCGIS_PORTAL_TARGET is injected as "" by
 * webpack's DefinePlugin) and when not running on the local dev server.
 *
 * The rewriter is composed INTO the single request interceptor in portal.js rather than
 * registered on its own — ArcGIS only runs the first interceptor whose urls match a
 * request, so the rewrite and token logic must share one interceptor.
 *
 * @returns {((params: {url: string}) => void) | null}
 */
export function getDevRewriter() {
  // Injected at build time by DefinePlugin; empty in production.
  const target = process.env.ARCGIS_PORTAL_TARGET;
  if (!target) return null;

  // Only rewrite when actually running on the local dev server.
  const host = window.location.hostname;
  if (!(host === "localhost" || host === "127.0.0.1")) return null;

  const targetOrigin = new URL(target).origin; // e.g. https://gis.example.com
  const proxyOrigin = window.location.origin; // e.g. https://localhost:8080

  return function rewrite(params) {
    if (params.url && params.url.startsWith(targetOrigin)) {
      params.url = params.url.replace(targetOrigin, proxyOrigin);
    }
  };
}
