/*
 * example-usage.sail
 *
 * Example SAIL showing how an Appian interface embeds the component AFTER the plugin
 * is deployed. Note: itemId is intentionally OMITTED — the component connects to the
 * portal and renders a basemap view with no specific map linked. Add a!save / a
 * dropdown later to bind a WebMap when one is chosen.
 *
 * The token comes from the GIS_getArcGisToken integration (secure, server-side).
 */

a!localVariables(
  /* Call the integration once to mint/validate the portal token. */
  local!conn: rule!GIS_getArcGisToken(),

  {
    /* SAIL fn = <plugin-key with dots as underscores>_<rule-name>, i.e.
       com.keycaptureenergy.maps + arcgisEnterpriseMapDisplayField */
    com_keycaptureenergy_maps_arcgisEnterpriseMapDisplayField(
      portalUrl: "https://<PORTAL_HOST>/portal",
      token: local!conn.result.body.accessToken,

      /* No map bound — connection-only proof. Leave itemId empty. */
      itemId: "",

      /* Defaults used while no WebMap is bound. */
      basemap: "arcgis/topographic",
      center: "-97.74,30.27",
      zoom: 6,

      /* Interactive outputs flow back into Appian variables. */
      selectedFeature: a!save(local!selectedFeature),
      viewExtent: a!save(local!viewExtent),
      connectionStatus: a!save(local!connectionStatus)
    )
  }
)
