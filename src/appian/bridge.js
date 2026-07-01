/**
 * bridge.js
 *
 * Thin wrapper over the Appian Component client API (`Appian.Component`), which is
 * injected into the component iframe by the script loaded from APPIAN_JS_SDK_URI in
 * index.html. Centralizing access here keeps the rest of the code testable and makes
 * the Appian contract explicit.
 *
 * See: Appian UI SDK "JavaScript API" reference.
 */

function api() {
  // window.Appian is provided by the Appian-hosted SDK script at runtime.
  if (typeof window !== "undefined" && window.Appian && window.Appian.Component) {
    return window.Appian.Component;
  }
  return null;
}

/** Register a handler that fires with the latest parameter values from Appian. */
export function onNewValue(handler) {
  const a = api();
  if (a) {
    a.onNewValue(handler);
  } else {
    // Local dev (outside Appian): synthesize from query string / globals so the
    // component still runs under `npm run serve`.
    const params = Object.fromEntries(new URLSearchParams(window.location.search));
    handler(Object.assign({}, window.__APPIAN_DEV_VALUES__, params));
  }
}

/** Push an output parameter value back to Appian. No-op outside Appian. */
export function saveValue(key, value) {
  const a = api();
  if (a) {
    a.saveValue(key, value);
  } else {
    // eslint-disable-next-line no-console
    console.info("[appian-dev] saveValue", key, value);
  }
}

/** Surface a validation message in the Appian interface. */
export function setValidations(messages) {
  const a = api();
  if (a) {
    a.setValidations(messages);
  } else {
    // eslint-disable-next-line no-console
    console.warn("[appian-dev] validations", messages);
  }
}

/** Tell Appian the component finished its initial render (clears the loading state). */
export function ready() {
  const a = api();
  if (a && typeof a.componentReady === "function") {
    a.componentReady();
  }
}
