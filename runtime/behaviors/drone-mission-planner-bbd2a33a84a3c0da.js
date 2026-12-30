export default async function install(app) {
  const [GraphicsLayer, Graphic, SketchViewModel, geometryEngine, webMercatorUtils, Polyline, Polygon, esriRequest] = await Promise.all([
    app.import("esri/layers/GraphicsLayer"),
    app.import("esri/Graphic"),
    app.import("esri/widgets/Sketch/SketchViewModel"),
    app.import("esri/geometry/geometryEngine"),
    app.import("esri/geometry/support/webMercatorUtils"),
    app.import("esri/geometry/Polyline"),
    app.import("esri/geometry/Polygon"),
    app.import("esri/request")
  ]);
  const plannerMount = app.getMount("mission-planner");
  const resultMount = app.getMount("mission-results");
  const aoiLayer = new GraphicsLayer({ id: "drone-planner-aoi", title: "Mission area", listMode: "hide" });
  app.map.add(aoiLayer);
  const routes = new GraphicsLayer({
    id: "drone-planner-routes",
    title: "Estimated flight lines",
    listMode: "hide"
  });
  app.map.add(routes);
  const sketch = new SketchViewModel({
    view: app.view,
    layer: aoiLayer,
    creationMode: "single",
    polygonSymbol: { type: "simple-fill", color: [34, 197, 94, 0.16], outline: { color: "#b7ff2a", width: 2 } },
    updateOnGraphicClick: true
  });
  let aoi = null;
  let fileInput = null;
  const state = { altitude: 121.92, front: 80, side: 70, speed: 6.035, altitudeUnit: "ft", speedUnit: "mph", model: "mavic3e", pattern: "area" };
  let shownAltitudeUnit = "ft";
  let shownSpeedUnit = "mph";
  const models = {
    mavic3e: { label: "DJI Mavic 3 Enterprise", sensorW: 17.3, sensorH: 13.0, focal: 12.0 },
    phantom4rtk: { label: "DJI Phantom 4 RTK", sensorW: 13.2, sensorH: 8.8, focal: 8.8 },
    matricep1: { label: "DJI Matrice 350 + Zenmuse P1 (35 mm)", sensorW: 35.9, sensorH: 24.0, focal: 35.0 }
  };
  const style = document.createElement("style");
  style.textContent = `
    #app-mount-mission-planner .drone-stack, #app-mount-mission-results .drone-results { display:grid; gap:12px; min-width:0; }
    #app-mount-mission-planner .drone-row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
    #app-mount-mission-planner .drone-field { display:grid; gap:4px; color:var(--app-text-muted); font-size:12px; }
    #app-mount-mission-planner .drone-actions { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    #app-mount-mission-planner .drone-help { color:var(--app-text-muted); font-size:12px; line-height:1.4; }
    #app-mount-mission-results .metric-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    #app-mount-mission-results .metric { padding:10px; border:1px solid var(--app-border-subtle); border-radius:var(--app-radius); background:var(--app-surface-raised); }
    #app-mount-mission-results .metric-label { color:var(--app-text-muted); font-size:11px; text-transform:uppercase; letter-spacing:.06em; }
    #app-mount-mission-results .metric-value { color:var(--app-text); font-size:21px; font-weight:600; margin-top:3px; }
    #app-mount-mission-results .assumptions { color:var(--app-text-muted); font-size:12px; line-height:1.45; border-top:1px solid var(--app-border-subtle); padding-top:10px; }
  `;
  plannerMount.append(style);
  const make = (tag, text) => { const el = document.createElement(tag); if (text) el.textContent = text; return el; };
  const field = (label, element) => { const wrap = make("label"); wrap.className = "drone-field"; wrap.textContent = label; wrap.append(element); return wrap; };
  const numberInput = (value, min, max, step) => { const el = document.createElement("calcite-input-text"); el.setAttribute("type", "number"); el.value = String(value); el.setAttribute("min", String(min)); el.setAttribute("max", String(max)); el.setAttribute("step", String(step)); return el; };
  const select = (values, current) => { const el = document.createElement("calcite-select"); for (const [value, label] of values) { const opt = document.createElement("calcite-option"); opt.value = value; opt.textContent = label; if (value === current) opt.selected = true; el.append(opt); } return el; };
  const title = make("div", "Set a camera model, then draw or import the area to estimate a nadir mapping mission."); title.className = "drone-help";
  const modelSelect = select(Object.entries(models).map(([key, value]) => [key, value.label]), state.model);
  const patternSelect = select([["area", "Area survey"], ["crosshatch", "Crosshatch survey"]], state.pattern);
  const altitudeUnitSelect = select([["ft", "Feet (ft)"], ["m", "Meters (m)"]], state.altitudeUnit);
  const speedUnitSelect = select([["mph", "Miles per hour (mph)"], ["mps", "Meters per second (m/s)"]], state.speedUnit);
  const altitudeInput = numberInput(400, 50, 1640, 5);
  const speedInput = numberInput(13.5, 2, 56, 0.5);
  const frontInput = numberInput(state.front, 50, 95, 1);
  const sideInput = numberInput(state.side, 50, 95, 1);
  const drawButton = document.createElement("calcite-button"); drawButton.textContent = "Draw area"; drawButton.setAttribute("icon-start", "polygon"); drawButton.setAttribute("width", "full");
  const importButton = document.createElement("calcite-button"); importButton.textContent = "Import boundary"; importButton.setAttribute("appearance", "outline"); importButton.setAttribute("icon-start", "upload"); importButton.setAttribute("width", "full");
  const clearButton = document.createElement("calcite-button"); clearButton.textContent = "Clear area"; clearButton.setAttribute("appearance", "transparent"); clearButton.setAttribute("icon-start", "trash"); clearButton.setAttribute("width", "full");
  const status = document.createElement("calcite-notice"); status.setAttribute("kind", "info"); status.setAttribute("icon", "information"); status.open = true;
  const statusTitle = make("div", "Ready for an area"); statusTitle.slot = "title";
  const statusMessage = make("div", "Draw a polygon or import KML, GeoJSON, or a zipped shapefile boundary."); statusMessage.slot = "message";
  status.append(statusTitle, statusMessage);
  const form = make("div"); form.className = "drone-stack";
  const details = make("div"); details.className = "drone-row"; details.append(field("Drone / camera", modelSelect), field("Plan type", patternSelect));
  const flight = make("div"); flight.className = "drone-row"; flight.append(field("Flight height", altitudeInput), field("Cruise speed", speedInput));
  const units = make("div"); units.className = "drone-row"; units.append(field("Height units", altitudeUnitSelect), field("Speed units", speedUnitSelect));
  const overlap = make("div"); overlap.className = "drone-row"; overlap.append(field("Front overlap (%)", frontInput), field("Side overlap (%)", sideInput));
  const actions = make("div"); actions.className = "drone-actions"; actions.append(drawButton, importButton);
  form.append(title, details, flight, units, overlap, actions, clearButton, status);
  plannerMount.append(form);
  function showStatus(titleText, message, kind) { status.setAttribute("kind", kind || "info"); statusTitle.textContent = titleText; statusMessage.textContent = message; status.open = true; }
  function readState() {
    state.model = modelSelect.value || "mavic3e"; state.pattern = patternSelect.value || "area";
    state.altitudeUnit = altitudeUnitSelect.value || "ft"; state.speedUnit = speedUnitSelect.value || "mph";
    const enteredAltitude = Number(altitudeInput.value) || (state.altitudeUnit === "ft" ? 400 : 120);
    const enteredSpeed = Number(speedInput.value) || (state.speedUnit === "mph" ? 13.5 : 6);
    state.altitude = Math.max(20, Math.min(500, state.altitudeUnit === "ft" ? enteredAltitude * 0.3048 : enteredAltitude));
    state.speed = Math.max(1, Math.min(25, state.speedUnit === "mph" ? enteredSpeed * 0.44704 : enteredSpeed));
    state.front = Math.max(50, Math.min(95, Number(frontInput.value) || 80));
    state.side = Math.max(50, Math.min(95, Number(sideInput.value) || 70));
  }
  function syncUnitInputs(changed) {
    if (changed === "altitude") {
      const entered = Number(altitudeInput.value) || (shownAltitudeUnit === "ft" ? 400 : 120);
      const meters = shownAltitudeUnit === "ft" ? entered * 0.3048 : entered;
      shownAltitudeUnit = altitudeUnitSelect.value || "ft";
      altitudeInput.value = shownAltitudeUnit === "ft" ? String(Math.round(meters * 3.28084)) : String(Math.round(meters));
    }
    if (changed === "speed") {
      const entered = Number(speedInput.value) || (shownSpeedUnit === "mph" ? 13.5 : 6);
      const metersPerSecond = shownSpeedUnit === "mph" ? entered * 0.44704 : entered;
      shownSpeedUnit = speedUnitSelect.value || "mph";
      speedInput.value = shownSpeedUnit === "mph" ? String(Number((metersPerSecond * 2.23694).toFixed(1))) : String(Number(metersPerSecond.toFixed(1)));
    }
  }
  function fmt(value, digits) { return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits ?? 0 }).format(value); }
  function clearAll() { sketch.cancel(); aoi = null; aoiLayer.removeAll(); routes.removeAll(); resultMount.replaceChildren(); renderEmpty(); showStatus("Ready for an area", "Draw a polygon or import KML, GeoJSON, or a zipped shapefile boundary.", "info"); }
  function renderEmpty() { const box = make("div"); box.className = "drone-results"; const notice = document.createElement("calcite-notice"); notice.setAttribute("kind", "info"); notice.open = true; const h = make("div", "Estimate will appear here"); h.slot = "title"; const p = make("div", "Area, image count, estimated flight distance, and airtime update when you set an area."); p.slot = "message"; notice.append(h, p); box.append(notice); resultMount.replaceChildren(box); }
  function lineFeatures(polygon, spacing, cross) {
    const e = polygon.extent; const features = []; let pass = 0;
    const addSet = (vertical) => {
      const start = vertical ? e.xmin : e.ymin; const end = vertical ? e.xmax : e.ymax;
      for (let c = start + spacing / 2; c < end; c += spacing) {
        const line = vertical ? new Polyline({ spatialReference: polygon.spatialReference, paths: [[[c, e.ymin], [c, e.ymax]]] }) : new Polyline({ spatialReference: polygon.spatialReference, paths: [[[e.xmin, c], [e.xmax, c]]] });
        const clipped = geometryEngine.intersect(line, polygon);
        if (clipped && clipped.type === "polyline" && clipped.paths.length) { pass += 1; features.push(new Graphic({ geometry: clipped, attributes: { plan_type: cross ? "Crosshatch" : "Area survey", pass } })); }
      }
    };
    addSet(true); if (cross) addSet(false); return features;
  }
  function calculate() {
    if (!aoi) { renderEmpty(); return; }
    readState();
    const camera = models[state.model];
    const footprintW = state.altitude * (camera.sensorW / camera.focal);
    const footprintL = state.altitude * (camera.sensorH / camera.focal);
    const lineSpacing = Math.max(1, footprintW * (1 - state.side / 100));
    const photoSpacing = Math.max(1, footprintL * (1 - state.front / 100));
    const areaSqM = Math.abs(geometryEngine.geodesicArea(aoi, "square-meters"));
    const preview = lineFeatures(aoi, lineSpacing, state.pattern === "crosshatch");
    routes.removeAll();
    routes.addMany(preview);
    let lineLength = 0;
    for (const f of preview) lineLength += geometryEngine.geodesicLength(f.geometry, "meters");
    const turnAllowance = preview.length * Math.max(footprintW * 0.35, 12);
    const missionLength = lineLength + turnAllowance;
    const photos = Math.max(1, Math.ceil(lineLength / photoSpacing) + preview.length);
    const flightMinutes = missionLength / state.speed / 60;
    const gsdCm = (footprintW / 5280) * 100;
    const displayAltitude = state.altitudeUnit === "ft" ? state.altitude * 3.28084 : state.altitude;
    const displaySpeed = state.speedUnit === "mph" ? state.speed * 2.23694 : state.speed;
    const altitudeLabel = state.altitudeUnit === "ft" ? "ft AGL" : "m AGL";
    const speedLabel = state.speedUnit === "mph" ? "mph" : "m/s";
    const box = make("div"); box.className = "drone-results";
    const grid = make("div"); grid.className = "metric-grid";
    const metric = (label, value) => { const card = make("div"); card.className = "metric"; const l = make("div", label); l.className = "metric-label"; const v = make("div", value); v.className = "metric-value"; card.append(l, v); return card; };
    grid.append(metric("Area", areaSqM >= 1000000 ? `${fmt(areaSqM / 1000000, 2)} km²` : `${fmt(areaSqM / 10000, 2)} ha`), metric("Airtime", `${fmt(flightMinutes, 1)} min`), metric("Photos", fmt(photos)), metric("Flight distance", `${fmt(missionLength / 1000, 2)} km`), metric("Line spacing", `${fmt(lineSpacing, 1)} m`), metric("Approx. GSD", `${fmt(gsdCm, 1)} cm/px`));
    const assumptions = make("div", `Estimate uses ${camera.label}, a nadir camera, ${fmt(displayAltitude, 1)} ${altitudeLabel}, ${fmt(state.front)}% front / ${fmt(state.side)}% side overlap, and ${fmt(displaySpeed, 1)} ${speedLabel} cruise. ${state.pattern === "crosshatch" ? "Crosshatch adds a perpendicular coverage pass." : "Area survey uses one coverage direction."} Flight lines are clipped to the selected boundary; timing includes an approximate turn allowance but excludes takeoff, landing, batteries, terrain, wind, and airspace constraints.`); assumptions.className = "assumptions";
    box.append(grid, assumptions); resultMount.replaceChildren(box);
    showStatus("Mission estimate updated", `${fmt(preview.length)} planned flight lines are shown on the map. Drag the boundary to update.`, "success");
  }
  function setAoi(geometry) { aoi = geometry; aoiLayer.removeAll(); aoiLayer.add(new Graphic({ geometry, symbol: { type: "simple-fill", color: [34, 197, 94, 0.16], outline: { color: "#b7ff2a", width: 2 } } })); calculate(); }
  sketch.on("create", (event) => { if (event.state === "complete") setAoi(event.graphic.geometry); });
  sketch.on("update", (event) => { if (event.state === "complete" && event.graphics[0]) setAoi(event.graphics[0].geometry); });
  drawButton.addEventListener("click", () => { sketch.cancel(); showStatus("Draw mission area", "Click around the boundary, then double-click to finish. You can drag vertices afterward.", "info"); sketch.create("polygon"); });
  clearButton.addEventListener("click", clearAll);
  for (const el of [modelSelect, patternSelect]) el.addEventListener("calciteSelectChange", calculate);
  altitudeUnitSelect.addEventListener("calciteSelectChange", () => { syncUnitInputs("altitude"); calculate(); });
  speedUnitSelect.addEventListener("calciteSelectChange", () => { syncUnitInputs("speed"); calculate(); });
  for (const el of [altitudeInput, speedInput, frontInput, sideInput]) el.addEventListener("calciteInputTextChange", calculate);
  fileInput = document.createElement("input"); fileInput.type = "file"; fileInput.accept = ".kml,.geojson,.json,.zip,application/zip,application/x-zip-compressed"; fileInput.style.display = "none"; plannerMount.append(fileInput);
  importButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0]; if (!file) return;
    try {
      let rings = null;
      if (/\.zip$/i.test(file.name)) {
        showStatus("Reading shapefile", "Uploading the ZIP to ArcGIS for temporary conversion…", "info");
        const form = new FormData();
        form.append("file", file, file.name);
        form.append("filetype", "shapefile");
        form.append("publishParameters", JSON.stringify({ name: file.name.replace(/\.zip$/i, ""), targetSR: 3857 }));
        form.append("f", "json");
        const response = await esriRequest(`${app.portalUrl}/sharing/rest/content/features/generate`, { method: "post", body: form, responseType: "json" });
        const data = response.data;
        if (data.error) throw new Error(data.error.message || "ArcGIS could not convert the shapefile.");
        const layer = data.featureCollection?.layers?.find(item => item.featureSet?.features?.some(feature => feature.geometry?.rings));
        const feature = layer?.featureSet?.features?.find(item => item.geometry?.rings);
        if (!feature) throw new Error("The ZIP did not contain a polygon feature. Supply a zipped polygon shapefile with .shp, .shx, and .dbf files.");
        const geometry = feature.geometry;
        if (geometry.spatialReference?.wkid === 4326 || geometry.spatialReference?.latestWkid === 4326) {
          rings = geometry.rings.map(ring => ring.map(c => { const pt = webMercatorUtils.geographicToWebMercator({ type: "point", longitude: Number(c[0]), latitude: Number(c[1]), spatialReference: { wkid: 4326 } }); return [pt.x, pt.y]; }));
        } else {
          rings = geometry.rings;
        }
      } else {
      const text = await file.text();
      if (/\.kml$/i.test(file.name)) {
        const doc = new DOMParser().parseFromString(text, "text/xml"); const node = doc.querySelector("Polygon coordinates"); if (!node) throw new Error("No KML Polygon coordinates were found.");
        rings = [node.textContent.trim().split(/\s+/).map(pair => { const p = pair.split(","); const pt = webMercatorUtils.geographicToWebMercator({ type: "point", longitude: Number(p[0]), latitude: Number(p[1]), spatialReference: { wkid: 4326 } }); return [pt.x, pt.y]; })];
      } else {
        const data = JSON.parse(text); const feature = data.type === "FeatureCollection" ? data.features.find(f => f.geometry && f.geometry.type === "Polygon") : data.type === "Feature" ? data : { geometry: data };
        if (!feature || !feature.geometry || feature.geometry.type !== "Polygon") throw new Error("Import one Polygon from GeoJSON.");
        rings = feature.geometry.coordinates.map(ring => ring.map(c => { const pt = webMercatorUtils.geographicToWebMercator({ type: "point", longitude: Number(c[0]), latitude: Number(c[1]), spatialReference: { wkid: 4326 } }); return [pt.x, pt.y]; }));
      }
      }
      if (!rings?.length) throw new Error("No polygon boundary could be read from the file.");
      const polygon = new Polygon({ rings, spatialReference: { wkid: 3857 } });
      if (!polygon.extent) throw new Error("The imported boundary has no usable extent.");
      setAoi(polygon);
      app.view.goTo(polygon.extent.expand(1.2));
    } catch (error) { showStatus("Import could not be used", error.message || "Choose a valid KML or GeoJSON polygon.", "danger"); }
    fileInput.value = "";
  });
  renderEmpty();
  app.onCleanup(() => { sketch.destroy(); aoiLayer.removeAll(); routes.removeAll(); app.map.remove(aoiLayer); app.map.remove(routes); });
}