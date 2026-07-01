/**
 * webpack.config.js
 *
 * Bundles the ArcGIS Maps SDK for JavaScript (@arcgis/core) together with the Appian
 * component code into a static bundle that Appian can host inside a component iframe.
 *
 * Output layout (dist/) matches the Appian plugin package structure: the manifest at the
 * zip root, then <rule-name>/<major-version>/ holding the component's web content:
 *
 *   dist/
 *   ├── appian-component-plugin.xml                 (manifest, copied from project root)
 *   └── arcgisEnterpriseMapDisplayField/            (= <component rule-name>)
 *       └── v1/                                     (= major version folder)
 *           ├── index.html                          (html-entry-point, bundle injected)
 *           ├── arcgisEnterpriseMapDisplayField.[hash].js  (+ async chunks)
 *           ├── arcgisEnterpriseMapDisplayField_en_US.properties  (i18n bundle)
 *           └── assets/                             (@arcgis/core runtime assets + theme)
 *
 * `npm run package` then zips dist/ into a deployable plugin (see scripts/package.js).
 */

const path = require("path");
const webpack = require("webpack");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const CopyWebpackPlugin = require("copy-webpack-plugin");

// Must match <component rule-name="..."> in appian-component-plugin.xml — the deployable
// package requires a folder named after the rule-name, then a major-version subfolder.
const RULE_NAME = "arcgisEnterpriseMapDisplayField";
const VERSION_DIR = "v1"; // major version only (v1, v2, ...), per the Package Structure docs
const I18N_BUNDLE = `${RULE_NAME}_en_US.properties`;

// Build output for the component's web content goes in dist/<rule-name>/v1/. The manifest
// is copied to dist/ (the zip root) separately below, giving the required package layout:
//   dist/appian-component-plugin.xml
//   dist/<rule-name>/v1/{index.html, *.js, assets/, <rule-name>_en_US.properties}
const outDir = path.resolve(__dirname, "dist", RULE_NAME, VERSION_DIR);

// Surface whether the dev CORS proxy is active, so a missing/unseen env var is obvious.
if (process.env.WEBPACK_SERVE) {
  const target = process.env.ARCGIS_PORTAL_TARGET;
  console.log(
    target
      ? `[dev] ArcGIS proxy ON: /portal -> ${target}  (load with portalUrl=https://localhost:8080/portal)`
      : "[dev] ArcGIS proxy OFF: set ARCGIS_PORTAL_TARGET in THIS terminal to enable the CORS proxy"
  );
}

module.exports = {
  // Named entry so the main bundle is <rule-name>.<hash>.js AND async chunks get their own
  // unique [name]. The ArcGIS SDK lazy-loads many chunks via dynamic import() (e.g.
  // symbolUtils for feature rendering); without a [name]-based filename + explicit
  // chunkFilename, those chunks misresolve and fail with "Loading chunk ... failed".
  entry: { [RULE_NAME]: "./src/index.js" },
  output: {
    path: outDir,
    filename: "[name].[contenthash].js",
    chunkFilename: "[name].[contenthash].js",
    // "auto" resolves chunk URLs relative to the loading script — works both under the dev
    // server and under Appian's dynamic content URL.
    publicPath: "auto",
    clean: true,
  },
  resolve: {
    extensions: [".js"],
  },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: ["style-loader", "css-loader"],
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: "./src/index.html",
      filename: "index.html",
      // Keep the literal APPIAN_JS_SDK_URI script tag intact (do not minify it away).
      minify: false,
    }),
    // Inject the dev proxy target into the bundle so the client can rewrite absolute
    // portal/server URLs to the local proxy origin (dev only; "" in production builds).
    new webpack.DefinePlugin({
      "process.env.ARCGIS_PORTAL_TARGET": JSON.stringify(
        process.env.ARCGIS_PORTAL_TARGET || ""
      ),
    }),
    new CopyWebpackPlugin({
      patterns: [
        // ArcGIS runtime assets (workers, fonts, themes) referenced via esriConfig.assetsPath.
        {
          from: "node_modules/@arcgis/core/assets",
          to: "assets",
        },
        // The plugin manifest lives at the root of the zip, above the component dir.
        {
          from: "appian-component-plugin.xml",
          to: path.resolve(__dirname, "dist", "appian-component-plugin.xml"),
        },
        // Internationalization bundle — must sit in the component version folder next to
        // index.html, named <rule-name>_<locale>.properties.
        {
          from: `src/${I18N_BUNDLE}`,
          to: I18N_BUNDLE,
        },
      ],
    }),
  ],
  performance: {
    // The ArcGIS SDK is large by nature; silence size warnings for this POC.
    hints: false,
  },
  devServer: {
    static: { directory: outDir },
    port: 8080,
    open: true,
    // Serve over HTTPS: the ArcGIS SDK upgrades portal/token requests to https, so an
    // http dev server can't answer them (request fails as "CORS request did not succeed",
    // status null). webpack-dev-server auto-generates a self-signed localhost cert; accept
    // the one-time browser warning at https://localhost:8080. Load the app over https too.
    server: "https",
    // DEV-ONLY CORS workaround.
    //
    // ArcGIS Enterprise only returns CORS headers for origins on its allow-list, so
    // the browser blocks direct calls from http://localhost:8080 to the portal. When
    // ARCGIS_PORTAL_TARGET is set (e.g. https://gis.example.com), the dev server proxies
    // /portal/* to it server-side, so the browser sees a same-origin response.
    //
    //   PowerShell:  $env:ARCGIS_PORTAL_TARGET = "https://<portal-host>"; npm run serve
    //   Then load:   http://localhost:8080/?portalUrl=http://localhost:8080/portal&token=<dev-token>
    //
    // This is NOT a production fix — the deployed component still requires the Appian
    // Dynamic Content URL to be added to the portal's allowed-origins list.
    ...(process.env.ARCGIS_PORTAL_TARGET
      ? {
          proxy: [
            {
              // Web-adaptor context paths to forward to the portal host:
              //   /portal  = portal REST
              //   /server  = federated GIS server (default web-adaptor name)
              //   /hosting = this deployment's hosting server (holds Hosted feature layers)
              // The hosting server's name is deployment-specific; add any others here.
              context: ["/portal", "/server", "/hosting"],
              target: process.env.ARCGIS_PORTAL_TARGET,
              changeOrigin: true,
              // DEV-ONLY: Node doesn't use the OS trust store, so an internal/self-signed
              // portal cert (which your browser already trusts) is rejected with secure:true,
              // surfacing as a generic "NetworkError" in the browser. Skip upstream cert
              // verification for local dev only. There is no proxy in production.
              secure: false,
            },
          ],
        }
      : {}),
  },
};
