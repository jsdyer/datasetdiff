export const MAX_BYTES = 32 * 1024 * 1024;
export const FEATURE_ID = "@id";
export const propertyKey = (name) => "property:" + name;
const owns = (object, key) => Object.hasOwn(object, key);

// Only count separators outside quotes on the first nonempty logical record.
// A tab inside a quoted CSV header (or a comma in a TSV one) is literal.
function delimiterFor(text, path) {
  let quoted = false, commas = 0, tabs = 0, started = false;
  for (const ch of text) {
    if (!quoted && (ch === "\n" || ch === "\r")) {
      if (started) break;
      continue;
    }
    started = true;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === ",") commas++;
    else if (!quoted && ch === "\t") tabs++;
  }
  return tabs && (!commas || path.endsWith(".tsv")) ? "\t" : ",";
}

function csvRows(text, delimiter) {
  const rows = [];
  let row = [],
    value = "",
    quoted = false,
    closed = false,
    started = false;
  function endRow() {
    if (started || value || row.length) rows.push([...row, value]);
    row = [];
    value = "";
    started = false;
    closed = false;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else value += ch;
    } else if (ch === delimiter) {
      row.push(value);
      value = "";
      closed = false;
      started = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else if (ch === '"' && !value && !closed) {
      quoted = true;
      started = true;
    } else {
      if (closed || ch === '"')
        throw Error(
          "Invalid CSV quoting near record " + (rows.length + 1) + ".",
        );
      value += ch;
      started = true;
    }
  }
  if (quoted) throw Error("A CSV quoted field is missing its closing quote.");
  endRow();
  return rows;
}

function validGeometry(geometry) {
  if (geometry === null) return true;
  if (!geometry || typeof geometry !== "object" || Array.isArray(geometry))
    return false;
  if (geometry.type === "GeometryCollection") {
    return (
      Array.isArray(geometry.geometries) &&
      geometry.geometries.every((g) => g !== null && validGeometry(g))
    );
  }
  const depths = {
    Point: 0,
    MultiPoint: 1,
    LineString: 1,
    MultiLineString: 2,
    Polygon: 2,
    MultiPolygon: 3,
  };
  if (!owns(depths, geometry.type)) return false;
  function positions(coords, depth) {
    if (!Array.isArray(coords)) return false;
    if (depth === 0) return coords.length >= 2 && coords.every(Number.isFinite);
    return coords.every((c) => positions(c, depth - 1));
  }
  return positions(geometry.coordinates, depths[geometry.type]);
}

export function parseDataset(input, name = "") {
  const text = input.replace(/^\uFEFF/, "");
  const path = name.split(/[?#]/)[0].toLowerCase();
  const geo =
    /\.(geojson|json)$/.test(path) ||
    (!/\.(csv|tsv)$/.test(path) && text.trimStart().startsWith("{"));
  if (geo) {
    const data = JSON.parse(text, (_key, value) => {
      if (
        typeof value === "number" &&
        (!Number.isFinite(value) ||
          (Number.isInteger(value) && !Number.isSafeInteger(value)))
      ) {
        throw Error(
          "A JSON number exceeds safe precision. Encode large identifiers as strings.",
        );
      }
      return value;
    });
    if (data?.type !== "FeatureCollection" || !Array.isArray(data.features))
      throw Error("Expected a GeoJSON FeatureCollection.");
    const fields = new Set();
    const rows = data.features.map((f, i) => {
      if (
        f?.type !== "Feature" ||
        !owns(f, "geometry") ||
        !owns(f, "properties") ||
        (f.properties !== null &&
          (typeof f.properties !== "object" || Array.isArray(f.properties))) ||
        !validGeometry(f.geometry)
      ) {
        throw Error("Invalid GeoJSON feature at position " + (i + 1) + ".");
      }
      Object.keys(f.properties ?? {}).forEach((key) => fields.add(key));
      const row = { fields: f.properties, geometry: f.geometry };
      if (owns(f, "id")) row.id = f.id;
      return row;
    });
    return { format: "GeoJSON", fields: [...fields], rows };
  }
  const delimiter = delimiterFor(text, path);
  const [fields, ...values] = csvRows(text, delimiter);
  if (
    !fields ||
    fields.some((f) => !f.trim()) ||
    new Set(fields).size !== fields.length
  ) {
    throw Error("CSV needs one header row with unique, nonempty column names.");
  }
  const rows = values.map((r, i) => {
    if (r.length !== fields.length)
      throw Error(
        "CSV record " +
          (i + 2) +
          " has " +
          r.length +
          " fields. Expected " +
          fields.length +
          ".",
      );
    return { fields: Object.fromEntries(fields.map((k, j) => [k, r[j]])) };
  });
  return { format: "CSV", delimiter, fields, rows };
}

// These columns often describe the export, even when every value is unique.
// Treat the names as clues only. A publisher can document different semantics.
export function exportField(name) {
  return /^(?:_id|object[ _-]?id(?:_\d+)?|(?:ogc_)?fid|row[ _-]?(?:id|num(?:ber)?))$/i.test(name.trim());
}
function keyPriority(name) {
  if (exportField(name)) return 4;
  if (/^(global[ _-]?id|uuid|guid|asset[ _-]?(?:id|number|no)|record[ _-]?id|application[ _-]?id|permit[ _-]?(?:id|number|no)|facility[ _-]?id)$/i.test(name.trim())) return 0;
  if (/^(id|uid)$/i.test(name.trim())) return 1;
  return 3;
}

export function keyOptions(before, after) {
  if (before.format !== after.format)
    throw Error("Both snapshots must have the same format.");
  const left = new Set(before.fields),
    right = new Set(after.fields);
  const fields = [...new Set([...left, ...right])].filter(
    (k) =>
      (left.has(k) || (before.format === "GeoJSON" && !before.rows.length)) &&
      (right.has(k) || (after.format === "GeoJSON" && !after.rows.length)),
  );
  const options = fields.map(name => {
    const original = after.originalNames?.get(name);
    const priority = original && exportField(original) ? 4 : keyPriority(name);
    return { value: propertyKey(name), label: name, priority };
  });
  if (before.format === "GeoJSON")
    options.push({ value: FEATURE_ID, label: "Feature ID (top-level)", priority: 2 });
  options.sort((a,b) => a.priority - b.priority || a.label.localeCompare(b.label));
  return options;
}

// Only allow unambiguous one-to-one renames. Preserve both input datasets
// so changing the mapping always starts from the original header rows.
export function pairedSnapshot(before, after, pairs) {
  if (!pairs.length) return after;
  if (before.format !== "CSV" || after.format !== "CSV")
    throw Error("Only delimited files support header mapping.");
  const left = new Set(before.fields), right = new Set(after.fields);
  const rename = new Map();
  for (const [oldName, newName] of pairs) {
    if (!left.delete(oldName) || !right.delete(newName) ||
        before.fields.includes(newName) || after.fields.includes(oldName))
      throw Error("Choose a distinct later column for each unmatched earlier column.");
    rename.set(newName, oldName);
  }
  const fields = after.fields.map(name => rename.get(name) ?? name);
  const rows = after.rows.map(row => ({
    fields: Object.fromEntries(after.fields.map((name,i) => [fields[i], row.fields[name]])),
  }));
  return { ...after, fields, rows, originalNames: new Map(pairs) };
}

function sample(row, i) {
  const text = JSON.stringify(row.fields ?? {});
  return { record: i + 1, text: text.length > 260 ? text.slice(0,260)+"…" : text };
}

function indexed(data, key, side) {
  const keys = Array.isArray(key) ? key : [key];
  if (!keys.length || new Set(keys).size !== keys.length)
    throw Error("Choose distinct key fields.");
  const getters = keys.map(k => {
    if (k === FEATURE_ID) {
      if (data.format !== "GeoJSON") throw Error("CSV requires a column name as its key.");
      return row => row.id;
    }
    if (!k?.startsWith("property:")) throw Error("Choose a record ID.");
    const field = k.slice(9);
    if (!data.fields.includes(field) && (data.format === "CSV" || data.rows.length))
      throw Error(side + " snapshot has no column named " + field + ".");
    return row => row.fields && owns(row.fields, field) ? row.fields[field] : undefined;
  });
  const map = new Map();
  for (const [i, row] of data.rows.entries()) {
    const values = getters.map(get => get(row));
    if (values.some(id => (typeof id !== "number" && typeof id !== "string") ||
        (typeof id === "string" && !id.trim()))) {
      const error = Error(side+" snapshot has a missing or invalid key at record "+(i+1)+
        ". Select a populated string or numeric ID.");
      error.samples = [sample(row, i)];
      throw error;
    }
    const id = values.length === 1 ? values[0] : values;
    const token = JSON.stringify(id);
    if (map.has(token)) {
      const first = map.get(token);
      const error = Error(side+" snapshot repeats ID "+token.slice(0,140)+
        " in records "+(first.i+1)+" and "+(i+1)+". Choose a unique key or add a second field.");
      error.samples = [sample(first.row,first.i),sample(row,i)];
      throw error;
    }
    map.set(token, {id, row, i});
  }
  return map;
}

function overlap(left, right) {
  let count = 0;
  for (const token of left.keys()) if (right.has(token)) count++;
  return count;
}

// A distinct value per row only proves uniqueness within one file. Look for a
// shared, independently unique ID to check the pairs created by a suspect key.
function assess(before, after, key, left, right) {
  const parts = Array.isArray(key) ? key : [key];
  const options = keyOptions(before, after);
  const generated = options.filter(o => o.priority === 4);
  const risks = generated.filter(o => parts.includes(o.value));
  const feature = parts.includes(FEATURE_ID);
  const review = { matches: overlap(left,right), warnings: [] };
  if (risks.length) {
    const names = risks.map(o => o.label).join(" + ");
    review.warnings.push(names + " can be reassigned when a file is refreshed. A matching row number can point to a different record.");
  }
  if (!risks.length && !feature && !generated.length) return review;
  // Bound optional checks. Indexing the selected key always covers both files.
  const budget = Math.max(1,Math.min(6,Math.floor(2000000/Math.max(1,left.size+right.size))));
  const candidates = options.filter(o => !parts.includes(o.value) &&
    (risks.length || feature ? o.priority < 2 : o.priority === 4));
  for (const option of candidates.slice(0,budget)) {
    let first, second;
    try {
      first = indexed(before, option.value, "Earlier");
      second = indexed(after, option.value, "Later");
    } catch {
      // Missing values and duplicate labels cannot independently check a pair.
      continue;
    }
    const shared = overlap(first,second);
    if (!shared) continue;
    if (risks.length || feature) {
      let conflicts = 0, example;
      for (const [token,a] of left) {
        const b=right.get(token);
        if (!b) continue;
        const prev=a.row.fields[option.label], next=b.row.fields[option.label];
        if (prev === next) continue;
        conflicts++;
        example ??= { key:a.id, earlier:prev, later:next };
      }
      if (conflicts) {
        review.conflict = { field:option.label, conflicts, example };
        review.warnings.push(conflicts.toLocaleString("en-CA") + " of " + review.matches.toLocaleString("en-CA") +
          " matched pairs have different values in " + option.label + ".");
      }
      if (risks.length || conflicts || shared>review.matches) {
        review.alternative = { value:option.value, field:option.label, matches:shared };
        break;
      }
    } else if (parts.length===1 && options.some(o=>o.value===parts[0] && o.priority<2)) {
      let conflicts=0;
      const field=parts[0].slice(9);
      for (const [token,a] of first) {
        const b=second.get(token);
        if (b && a.row.fields[field] !== b.row.fields[field]) conflicts++;
      }
      if (conflicts) {
        review.contrast = { field:option.label, matches:shared, conflicts, selected:field };
        if (option.label.toLowerCase()==="_id") break;
      }
    }
  }
  return review;
}

export function checkKey(before, after, key) {
  const issues = [];
  const maps = [before,after].map((data, i) => {
    try {
      return indexed(data, key, i ? "Later" : "Earlier");
    } catch (error) {
      issues.push({message:error.message, samples:error.samples ?? []});
    }
  });
  if (issues.length) return {issues};
  const [left,right] = maps;
  const examples = [];
  for (const [token,a] of left) {
    const b = right.get(token);
    if (!b) continue;
    examples.push({id:token.slice(0,140), earlier:sample(a.row,a.i), later:sample(b.row,b.i)});
    if (examples.length === 2) break;
  }
  return {issues, examples, ...assess(before,after,key,left,right)};
}

export function suggestedKeys(before, after) {
  const keys = keyOptions(before,after);
  let budget = 4000000;
  const cost = Math.max(1,before.rows.length + after.rows.length);
  const next = keys.map((option,i) => {
    if (i >= 64 || (i > 0 && budget < cost)) return option;
    budget -= cost;
    try {
      const a=indexed(before,option.value,"Earlier"), b=indexed(after,option.value,"Later");
      return {...option,unique:true,matches:overlap(a,b)};
    } catch {
      return {...option,unique:false};
    }
  });
  // Don't promote an export column or an untested field. Leave the user a
  // choice when only generated IDs are available or no likely ID overlaps.
  const candidates = next.filter(k=>k.unique && k.priority<3 && k.matches);
  candidates.sort((a,b)=>a.priority-b.priority || b.matches-a.matches);
  const preferred = candidates[0] ?? next.find(k=>k.priority<3 && k.unique===false)
    ?? next.find(k=>k.priority===3 && k.unique && k.matches && !next.some(t=>t.priority===4));
  return {keys:next, preferred:preferred?.value ?? ""};
}

export function validateKey(data, key) {
  indexed(data, key, "Input");
}

function equal(a, b) {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => owns(b, k) && equal(a[k], b[k]))
  );
}

function recordChanges(a, b) {
  const out = [];
  function inspect(scope, field, source, target) {
    const hasBefore = owns(source, field),
      hasAfter = owns(target, field);
    if (hasBefore === hasAfter && equal(source[field], target[field])) return;
    const diff = { scope, field };
    if (hasBefore) diff.before = source[field];
    if (hasAfter) diff.after = target[field];
    out.push(diff);
  }
  const earlier = a.fields ?? {},
    later = b.fields ?? {};
  if ((a.fields === null) !== (b.fields === null)) {
    out.push({
      scope: "feature",
      field: "properties",
      before: a.fields,
      after: b.fields,
    });
  } else {
    for (const k of new Set([...Object.keys(earlier), ...Object.keys(later)]))
      inspect("property", k, earlier, later);
  }
  inspect("feature", "id", a, b);
  inspect("feature", "geometry", a, b);
  return out;
}

export function compare(before, after, key, {ignoreExportIds = false} = {}) {
  if (before.format !== after.format)
    throw Error("Both snapshots must have the same format.");
  const old = indexed(before, key, "Earlier"),
    current = indexed(after, key, "Later");
  const review = assess(before, after, key, old, current);
  const keyParts = Array.isArray(key) ? key : [key];
  const exportFields = new Set(keyOptions(before,after)
    .filter(o=>o.priority===4 && !keyParts.includes(o.value)).map(o=>o.label));
  let exportOnly = 0;
  const counts = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  const changes = [];
  for (const [token, item] of old) {
    const next = current.get(token);
    if (!next) {
      counts.removed++;
      changes.push({ kind: "removed", id: item.id, before: item.row });
      continue;
    }
    let fields = recordChanges(item.row, next.row);
    if (fields.length && exportFields.size) {
      const substantive = fields.filter(f=>f.scope!=="property" || !exportFields.has(f.field));
      if (!substantive.length) exportOnly++;
      if (ignoreExportIds) fields = substantive;
    }
    if (fields.length) {
      counts.changed++;
      changes.push({ kind: "changed", id: item.id, fields });
    } else counts.unchanged++;
  }
  for (const [token, item] of current) {
    if (!old.has(token)) {
      counts.added++;
      changes.push({ kind: "added", id: item.id, after: item.row });
    }
  }
  return {
    format: before.format,
    key,
    keyReview: review,
    exportOnly,
    exportFields: [...exportFields],
    ignoredExportFields: ignoreExportIds ? [...exportFields] : [],
    earlierRecords: old.size,
    laterRecords: current.size,
    counts,
    changes,
  };
}

export function changesCsv(report) {
  const rows = [
    ["change", "record_id", "scope", "field", "earlier_json", "later_json"],
  ];
  for (const c of report.changes) {
    if (c.kind === "changed") {
      for (const f of c.fields)
        rows.push([
          c.kind,
          c.id,
          f.scope,
          f.field,
          JSON.stringify(f.before),
          JSON.stringify(f.after),
        ]);
    } else
      rows.push([
        c.kind,
        c.id,
        "record",
        "",
        JSON.stringify(c.before),
        JSON.stringify(c.after),
      ]);
  }
  const cell = (value) => {
    let s = Array.isArray(value) ? JSON.stringify(value) : String(value ?? "");
    if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

// Keep feature members separate from properties even when the names coincide.
export function editedFields(changes) {
  const fields = new Map();
  for (const row of changes) {
    if (row.kind !== "changed") continue;
    for (const {scope, field} of row.fields) {
      const key = JSON.stringify([scope, field]);
      if (!fields.has(key)) fields.set(key, {scope, field, count:0});
      fields.get(key).count++;
    }
  }
  return [...fields.values()].sort((a,b) => b.count - a.count || a.field.localeCompare(b.field));
}

export function filterChanges(changes, {kind, search, field}) {
  const term = search.trim().toLowerCase();
  return changes.filter(row =>
    (kind === "all" || row.kind === kind) &&
    (!term || String(row.id).toLowerCase().includes(term)) &&
    (!field || row.fields?.some(f => f.scope === field.scope && f.field === field.field))
  );
}
