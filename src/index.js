/**
 * index.js — component entry point.
 *
 * Wires the Appian parameter contract to the ArcGIS Enterprise connection and map view:
 *
 *   Appian INPUT  -> connect to portal -> (optionally) load WebMap -> render
 *   user clicks   -> ArcGIS view       -> saveValue() back to Appian
 *
 * The connection is established from portalUrl/token/appId regardless of whether a
 * WebMap (itemId) is bound, satisfying "connect without a specific map linked".
 */

import "./styles/map.css";
import * as Appian from "./appian/bridge.js";
import { connect, probe } from "./arcgis/portal.js";
import { MapController } from "./arcgis/mapController.js";

const container = document.getElementById("map-container");
let controller = null;
let lastConnectionKey = null;

function connectionKey(v) {
  return [v.portalUrl, v.token, v.appId].join("|");
}

async function handleNewValue(values) {
  const portalUrl = values.portalUrl && values.portalUrl.trim();

  // Without a portal we cannot connect; report it and validate.
  if (!portalUrl) {
    Appian.setValidations("Portal URL is required to connect to ArcGIS Enterprise.");
    Appian.saveValue("connectionStatus", "error:missing-portalUrl");
    Appian.ready();
    return;
  }
  Appian.setValidations([]); // clear

  // (Re)establish the portal connection only when connection inputs change.
  const key = connectionKey(values);
  if (key !== lastConnectionKey) {
    lastConnectionKey = key;
    const status = await probe({
      portalUrl,
      token: values.token && values.token.trim(),
      appId: values.appId && values.appId.trim(),
    });
    Appian.saveValue("connectionStatus", status);
    if (status !== "connected") {
      // Surface auth/connection problems before attempting any map load.
      Appian.setValidations(
        status === "unauthorized"
          ? "Could not authenticate to ArcGIS Enterprise. Check the token or OAuth app id."
          : `ArcGIS Enterprise connection problem: ${status.replace(/^error:/, "")}`
      );
      Appian.ready();
      return;
    }
    // Register credentials on the live SDK config for the subsequent map load.
    await connect({
      portalUrl,
      token: values.token && values.token.trim(),
      appId: values.appId && values.appId.trim(),
    });
  }

  // Render the view — bound WebMap or, when itemId is blank, a connected basemap view.
  if (!controller) {
    controller = new MapController(container, {
      onFeatureSelect: (feature) =>
        Appian.saveValue("selectedFeature", feature ? JSON.stringify(feature) : ""),
      onExtentChange: (extent) =>
        Appian.saveValue("viewExtent", JSON.stringify(extent)),
    });
  }

  try {
    await controller.render({
      itemId: values.itemId && values.itemId.trim(),
      basemap: values.basemap && values.basemap.trim(),
      center: values.center && values.center.trim(),
      zoom: values.zoom != null ? parseInt(values.zoom, 10) : undefined,
    });
  } catch (err) {
    Appian.saveValue("connectionStatus", `error:${err.message || err}`);
    Appian.setValidations(`Failed to render map: ${err.message || err}`);
  } finally {
    Appian.ready();
  }
}

Appian.onNewValue(handleNewValue);
