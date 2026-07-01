/**
 * mapController.js
 *
 * Owns the ArcGIS MapView lifecycle. Renders either:
 *   - a bound WebMap (when an itemId is supplied), or
 *   - a connected, map-less basemap view (when no itemId is bound) so the
 *     integration is demonstrably live before a specific map is chosen.
 *
 * Emits interaction events (feature click, extent change) so the host can relay
 * them back to Appian.
 */

import esriConfig from "@arcgis/core/config.js";
import Map from "@arcgis/core/Map.js";
import WebMap from "@arcgis/core/WebMap.js";
import MapView from "@arcgis/core/views/MapView.js";

// Tell the SDK where its bundled assets (workers, web fonts, etc.) live. Webpack
// copies @arcgis/core/assets into ./assets next to the bundle (see webpack.config.js).
esriConfig.assetsPath = "./assets";

export class MapController {
  /**
   * @param {HTMLElement} container element to mount the view in
   * @param {object} handlers
   * @param {(feature: object|null) => void} handlers.onFeatureSelect
   * @param {(extent: object) => void} handlers.onExtentChange
   */
  constructor(container, handlers = {}) {
    this.container = container;
    this.handlers = handlers;
    this.view = null;
  }

  /**
   * Render or re-render the view for the current parameters.
   *
   * @param {object} params
   * @param {string} [params.itemId]  WebMap to load; empty => map-less basemap view
   * @param {string} [params.basemap] basemap id when no WebMap is bound
   * @param {string} [params.center]  "lon,lat" when no WebMap is bound
   * @param {number} [params.zoom]    zoom when no WebMap is bound
   */
  async render({ itemId, basemap, center, zoom }) {
    // Tear down any existing view so parameter changes from Appian re-initialize cleanly.
    if (this.view) {
      this.view.destroy();
      this.view = null;
    }

    let map;
    if (itemId) {
      // Bound to a specific portal WebMap.
      map = new WebMap({ portalItem: { id: itemId } });
    } else {
      // No map linked: stand up a connected basemap view rooted at the portal.
      map = new Map({ basemap: basemap || "arcgis/topographic" });
    }

    const viewProps = { container: this.container, map };
    if (!itemId) {
      if (center) {
        viewProps.center = center.split(",").map((n) => parseFloat(n.trim()));
      }
      if (Number.isFinite(zoom)) {
        viewProps.zoom = zoom;
      }
    }

    this.view = new MapView(viewProps);
    await this.view.when();

    this._wireInteractions();
    return this.view;
  }

  _wireInteractions() {
    const { onFeatureSelect, onExtentChange } = this.handlers;

    // Click -> hitTest -> report the topmost graphic's attributes + geometry.
    if (onFeatureSelect) {
      this.view.on("click", async (event) => {
        const response = await this.view.hitTest(event);
        const hit = response.results.find((r) => r.graphic);
        if (hit && hit.graphic) {
          onFeatureSelect({
            attributes: hit.graphic.attributes || {},
            geometry: hit.graphic.geometry ? hit.graphic.geometry.toJSON() : null,
            layerId: hit.graphic.layer ? hit.graphic.layer.id : null,
          });
        } else {
          onFeatureSelect(null);
        }
      });
    }

    // Debounced extent reporting on pan/zoom settle.
    if (onExtentChange) {
      this.view.watch("stationary", (isStationary) => {
        if (isStationary && this.view.extent) {
          onExtentChange(this.view.extent.toJSON());
        }
      });
    }
  }

  destroy() {
    if (this.view) {
      this.view.destroy();
      this.view = null;
    }
  }
}
