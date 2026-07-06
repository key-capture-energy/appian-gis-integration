/**
 * validate-plugin.js
 *
 * Offline structural validation of the packaged Appian Component Plugin, replicating the
 * checks Appian's deployer runs when a zip is uploaded (Admin Console > Plug-ins). Catches
 * the class of error that surfaces there as e.g. "A rule-name must be specified" —
 * before submitting the plugin to Appian for (re)approval.
 *
 * Ground truth for the rules: Appian docs (reference-manifest.html, reference-structure.html,
 * 26.x) and the official samples in github.com/appian/integration-sdk-examples
 * "Component Plug-in (CP) Examples". Notable rules the samples establish:
 *   - <parameter> fields are CHILD ELEMENTS (<name>/<category>/<type>), never attributes
 *   - <sdk-version> is present on every <component>
 *   - event-category parameters carry no <type>
 *   - zip root holds appian-component-plugin.xml + one folder per rule-name, with a
 *     v<major> subfolder containing the entry point and <rule-name>_en_US.properties
 *
 * Usage:
 *   node scripts/validate-plugin.js                      # newest appian-gis-poc-*.zip
 *   node scripts/validate-plugin.js <plugin.zip>         # a specific zip
 *   node scripts/validate-plugin.js --dir dist           # an unzipped package tree
 *   node scripts/validate-plugin.js --manifest <file>    # manifest-only checks
 *
 * Exits 0 when valid (warnings allowed), 1 on any error. Dependency-free on purpose,
 * like scripts/package.js: zip extraction shells out to the platform tool.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

// ---------------------------------------------------------------------------
// Minimal strict XML parser — elements, attributes, text, comments, prolog.
// (No namespaces/CDATA; the manifest grammar needs none.) Deliberately strict:
// anything Appian's parser would reject should throw here too.
// ---------------------------------------------------------------------------

function parseXml(src) {
  let i = 0;

  const err = (msg) => {
    const line = src.slice(0, i).split("\n").length;
    throw new Error(`XML error at line ${line}: ${msg}`);
  };
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const name = () => {
    const m = /^[A-Za-z_][\w.:-]*/.exec(src.slice(i));
    if (!m) err("expected a name");
    i += m[0].length;
    return m[0];
  };
  const decode = (s) =>
    s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  const misc = () => {
    for (;;) {
      ws();
      if (src.startsWith("<?", i)) {
        const e = src.indexOf("?>", i);
        if (e < 0) err("unterminated <? ... ?>");
        i = e + 2;
      } else if (src.startsWith("<!--", i)) {
        const e = src.indexOf("-->", i);
        if (e < 0) err("unterminated comment");
        i = e + 3;
      } else if (src.startsWith("<!", i)) {
        const e = src.indexOf(">", i);
        if (e < 0) err("unterminated <! ... >");
        i = e + 1;
      } else break;
    }
  };

  function element() {
    if (src[i] !== "<") err("expected '<'");
    i++;
    const tag = name();
    const attrs = {};
    for (;;) {
      ws();
      if (src.startsWith("/>", i)) {
        i += 2;
        return { tag, attrs, children: [], text: "" };
      }
      if (src[i] === ">") {
        i++;
        break;
      }
      const an = name();
      ws();
      if (src[i] !== "=") err(`attribute '${an}' missing '='`);
      i++;
      ws();
      const q = src[i];
      if (q !== '"' && q !== "'") err(`attribute '${an}' value must be quoted`);
      i++;
      const e = src.indexOf(q, i);
      if (e < 0) err(`unterminated value for attribute '${an}'`);
      attrs[an] = decode(src.slice(i, e));
      i = e + 1;
    }
    const children = [];
    let text = "";
    for (;;) {
      if (i >= src.length) err(`unexpected end of file inside <${tag}>`);
      if (src.startsWith("<!--", i)) {
        const e = src.indexOf("-->", i);
        if (e < 0) err("unterminated comment");
        i = e + 3;
        continue;
      }
      if (src.startsWith("</", i)) {
        i += 2;
        const close = name();
        ws();
        if (src[i] !== ">") err(`malformed </${close}>`);
        i++;
        if (close !== tag) err(`mismatched tags: <${tag}> closed by </${close}>`);
        return { tag, attrs, children, text: decode(text.trim()) };
      }
      if (src[i] === "<") {
        children.push(element());
        continue;
      }
      const next = src.indexOf("<", i);
      const end = next < 0 ? src.length : next;
      text += src.slice(i, end);
      i = end;
    }
  }

  misc();
  const root = element();
  misc();
  if (i < src.length) err("content after the root element");
  return root;
}

const kids = (el, tag) => el.children.filter((c) => c.tag === tag);
const kid = (el, tag) => kids(el, tag)[0];

// ---------------------------------------------------------------------------
// Manifest checks
// ---------------------------------------------------------------------------

// Scalar parameter types seen in Appian docs/samples. Unknowns warn, not fail,
// so a doc gap here never blocks a legitimate manifest.
const KNOWN_TYPES = new Set([
  "Text",
  "Integer",
  "Decimal",
  "Boolean",
  "Date",
  "Time",
  "DateTime",
  "Document",
  "User",
  "Group",
]);
const CATEGORIES = new Set(["input-only", "input-output", "event"]);

function checkManifest(xmlSource, report) {
  let root;
  try {
    root = parseXml(xmlSource);
  } catch (e) {
    report.error(e.message);
    return null;
  }

  if (root.tag !== "appian-component-plugin") {
    report.error(`root element is <${root.tag}>, expected <appian-component-plugin>`);
    return null;
  }
  for (const a of ["name", "key"]) {
    if (!root.attrs[a]) report.error(`<appian-component-plugin> missing required '${a}' attribute`);
  }

  const info = kid(root, "plugin-info");
  if (!info) {
    report.error("missing <plugin-info>");
  } else {
    for (const t of ["description", "vendor", "support", "version"]) {
      if (!kid(info, t)) report.error(`<plugin-info> missing <${t}>`);
    }
    const vendor = kid(info, "vendor");
    if (vendor && (!vendor.attrs.name || !vendor.attrs.url))
      report.error("<vendor> requires 'name' and 'url' attributes");
    const support = kid(info, "support");
    if (support && support.attrs.supported === undefined)
      report.error("<support> requires a 'supported' attribute");
  }

  const components = kids(root, "component");
  if (components.length === 0) {
    report.error("no <component> declared");
    return null;
  }

  const out = [];
  for (const comp of components) {
    const ruleName = comp.attrs["rule-name"];
    const label = ruleName ? `component '${ruleName}'` : "component (no rule-name)";

    // The failure mode this repo actually hit: fields as attributes instead of elements.
    for (const a of Object.keys(comp.attrs)) {
      if (a !== "rule-name" && a !== "version")
        report.error(
          `${label}: '${a}' is an attribute — <component> allows only rule-name/version ` +
            `attributes; '${a}' must be a child element (e.g. <${a}>...</${a}>)`
        );
    }
    if (!ruleName) report.error("a <component> is missing its 'rule-name' attribute — Appian reports this as \"A rule-name must be specified\"");
    else if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(ruleName))
      report.warn(`${label}: rule-name is not simple alphanumeric camelCase`);
    const version = comp.attrs.version;
    if (!version) report.error(`${label}: missing 'version' attribute`);
    else if (!/^\d+\.\d+\.\d+$/.test(version))
      report.error(`${label}: version '${version}' is not <major>.<minor>.<patch>`);

    if (!kid(comp, "sdk-version"))
      report.error(`${label}: missing <sdk-version> (every official sample declares it; e.g. <sdk-version>2.0.0</sdk-version>)`);
    if (!kid(comp, "html-entry-point")) report.error(`${label}: missing <html-entry-point>`);

    const params = [];
    for (const p of kids(comp, "parameter")) {
      if (Object.keys(p.attrs).length > 0) {
        // Attribute form is the root defect; the missing-child errors below would just
        // restate it, so report once and move on.
        report.error(
          `${label}: <parameter${p.attrs.name ? ` name="${p.attrs.name}"` : ""}> declared with ` +
            `attributes (${Object.keys(p.attrs).join(", ")}) — parameters use child elements: ` +
            "<parameter><name>..</name><category>..</category><type>..</type></parameter>"
        );
        continue;
      }
      const pName = kid(p, "name") && kid(p, "name").text;
      const category = kid(p, "category") && kid(p, "category").text;
      const typeEl = kid(p, "type");
      const pLabel = `${label} parameter '${pName || "?"}'`;

      if (!pName) report.error(`${label}: a <parameter> has no <name>`);
      if (!category) report.error(`${pLabel}: missing <category>`);
      else if (!CATEGORIES.has(category))
        report.error(`${pLabel}: category '${category}' is not one of ${[...CATEGORIES].join("/")}`);

      if (category === "event") {
        if (typeEl) report.warn(`${pLabel}: event parameters take no <type> in the official samples`);
      } else if (category) {
        if (!typeEl) report.error(`${pLabel}: missing <type>`);
        else if (typeEl.children.length === 0 && !KNOWN_TYPES.has(typeEl.text))
          report.warn(`${pLabel}: type '${typeEl.text}' not in the known scalar type list`);
      }
      if (pName) params.push({ name: pName, category });
    }

    out.push({
      ruleName,
      majorVersion: version ? version.split(".")[0] : null,
      entryPoint: kid(comp, "html-entry-point") ? kid(comp, "html-entry-point").text : null,
      params,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Package-tree checks (an extracted zip, or dist/)
// ---------------------------------------------------------------------------

function checkTree(rootDir, report) {
  const manifestPath = path.join(rootDir, "appian-component-plugin.xml");
  if (!fs.existsSync(manifestPath)) {
    report.error("appian-component-plugin.xml is not at the package root");
    return;
  }
  const components = checkManifest(fs.readFileSync(manifestPath, "utf8"), report);
  if (!components) return;

  for (const c of components) {
    if (!c.ruleName || !c.majorVersion) continue;
    const vDir = path.join(rootDir, c.ruleName, `v${c.majorVersion}`);
    if (!fs.existsSync(vDir)) {
      report.error(`missing folder ${c.ruleName}/v${c.majorVersion}/ at the package root`);
      continue;
    }
    if (c.entryPoint) {
      if (!fs.existsSync(path.join(vDir, c.entryPoint)))
        report.error(`entry point '${c.entryPoint}' not found in ${c.ruleName}/v${c.majorVersion}/`);
    }
    const bundleName = `${c.ruleName}_en_US.properties`;
    const bundlePath = path.join(vDir, bundleName);
    if (!fs.existsSync(bundlePath)) {
      report.error(
        `missing default i18n bundle ${c.ruleName}/v${c.majorVersion}/${bundleName} — deployment fails without it`
      );
      continue;
    }
    checkBundle(fs.readFileSync(bundlePath, "utf8"), c, report);
  }
}

function checkBundle(text, component, report) {
  const props = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) {
      report.warn(`i18n bundle for '${component.ruleName}': line has no '=': ${line.slice(0, 60)}`);
      continue;
    }
    props[line.slice(0, eq).trim()] = line.slice(eq + 1);
  }

  const b = `i18n bundle for '${component.ruleName}'`;
  for (const k of ["name", "description"]) {
    if (!props[k]) report.error(`${b}: missing required key '${k}'`);
  }
  const declared = new Set(component.params.map((p) => p.name));
  for (const p of component.params) {
    // input-output params may label the Value/SaveInto halves instead of the bare name.
    const hasLabel =
      props[`parameter.${p.name}.name`] ||
      (props[`parameter.${p.name}Value.name`] && props[`parameter.${p.name}SaveInto.name`]);
    if (!hasLabel) report.warn(`${b}: no display name key for parameter '${p.name}'`);
    if (!props[`parameter.${p.name}.description`])
      report.warn(`${b}: no description key for parameter '${p.name}'`);
  }
  for (const k of Object.keys(props)) {
    const m = /^parameter\.([^.]+)\.(?:name|description)$/.exec(k);
    if (!m) continue;
    const base = m[1].replace(/(Value|SaveInto)$/, "");
    if (!declared.has(m[1]) && !declared.has(base))
      report.warn(`${b}: key '${k}' references a parameter not declared in the manifest`);
  }
}

// ---------------------------------------------------------------------------
// Zip extraction (platform tool, like scripts/package.js)
// ---------------------------------------------------------------------------

function extractZip(zipPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "appian-plugin-validate-"));
  if (process.platform === "win32") {
    execFileSync(
      "powershell",
      ["-NoProfile", "-Command", `Expand-Archive -Path '${zipPath}' -DestinationPath '${tmp}' -Force`],
      { stdio: "pipe" }
    );
  } else {
    execFileSync("unzip", ["-q", zipPath, "-d", tmp], { stdio: "pipe" });
  }
  return tmp;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function makeReport() {
  const errors = [];
  const warnings = [];
  return {
    error: (m) => errors.push(m),
    warn: (m) => warnings.push(m),
    errors,
    warnings,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const report = makeReport();
  const repoRoot = path.resolve(__dirname, "..");
  let target;

  if (argv[0] === "--manifest") {
    target = `manifest ${argv[1]}`;
    checkManifest(fs.readFileSync(argv[1], "utf8"), report);
  } else if (argv[0] === "--dir") {
    target = `directory ${argv[1]}`;
    checkTree(path.resolve(argv[1]), report);
  } else {
    let zip = argv[0];
    if (!zip) {
      const zips = fs
        .readdirSync(repoRoot)
        .filter((f) => /^appian-.*\.zip$/.test(f))
        .map((f) => path.join(repoRoot, f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      if (zips.length === 0) {
        console.error("No appian-*.zip found. Run `npm run build && npm run package` first.");
        process.exit(1);
      }
      zip = zips[0];
    }
    target = `zip ${path.basename(zip)}`;
    let tmp;
    try {
      tmp = extractZip(zip);
      checkTree(tmp, report);
    } finally {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  console.log(`Validated ${target}`);
  for (const w of report.warnings) console.log(`  WARN  ${w}`);
  for (const e of report.errors) console.log(`  ERROR ${e}`);
  if (report.errors.length === 0) {
    console.log(`  OK — ${report.warnings.length} warning(s), 0 errors. Structure matches the Appian package/manifest rules.`);
  } else {
    console.log(`  FAILED — ${report.errors.length} error(s), ${report.warnings.length} warning(s).`);
    process.exit(1);
  }
}

main();
