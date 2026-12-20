const $ = (id) => document.getElementById(id);
const sides = ["old", "new"];
const chosen = [null, null];
const releaseSources = new WeakMap();
const size = 25;
let pairs = [];
let editColumns = [];
let jumpAfterPage = false;
let identical = false;
function activeField() {
  return $("field-filter").value ? editColumns[Number($("field-filter").value)] : null;
}
function updateExpand() {
  const rows = [...$("entries").children];
  $("toggle-rows").hidden = !rows.length;
  $("toggle-rows").textContent = rows.every(d => d.open) ? "Collapse page" : "Expand page";
}
function showColumns(hint) {
  $("exercise").textContent = hint;
  $("exercise").hidden = false;
  $("columns").hidden = false;
  $("columns-heading").focus({preventScroll:true});
  $("columns").scrollIntoView({block:"start"});
}
$("toggle-rows").onclick = () => {
  const rows = [...$("entries").children];
  const open = rows.some(d => !d.open);
  for (const d of rows) d.open = open;
  updateExpand();
};
$("entries").addEventListener("toggle", updateExpand, true);
const fmt = n => n.toLocaleString("en-CA");
function short(value) {
  const text = JSON.stringify(value);
  return text.length > 85 ? text.slice(0,85)+"…" : text;
}
function selectedKey() {
  return $("second").value ? [$("key").value, $("second").value] : $("key").value;
}
function showProofLinks() {
  return selectedKey() === "property:record_id" &&
    chosen.every((file,i) => releaseSources.get(file) === editions[i]);
}
let worker,
  sequence = 0,
  start = 0;
function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function status(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}
function ask(action, values = {}) {
  worker.postMessage({ action, sequence: ++sequence, ...values });
}
function page(jump = false) {
  jumpAfterPage = jump;
  $("clear-filters").hidden = $("kind").value === "all" && !$("search").value;
  for (const button of $("stats").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.kind === $("kind").value));
  }
  $("entries").setAttribute("aria-busy", "true");
  $("csv").disabled = $("json").disabled = $("toggle-rows").disabled = true;
  $("prev").disabled = $("next").disabled = true;
  ask("page", {
    start,
    limit: size,
    search: $("search").value.trim(),
    kind: $("kind").value,
    field: activeField(),
  });
}
function cell(label, present, value) {
  const box = element("div", undefined, "value");
  const full = present ? JSON.stringify(value, null, 2) : "(absent)";
  box.append(
    element("small", label),
    element(
      "pre",
      full.length > 1500
        ? full.slice(0, 1500) + "… (full value in JSON)"
        : full,
    ),
  );
  return box;
}
function drawRow(row) {
  const details = element("details");
  const summary = element("summary");
  summary.append(
    element("span", row.kind, "badge " + row.kind),
    element("span", JSON.stringify(row.id)),
  );
  details.append(summary);
  if (row.fields) {
    for (const f of row.fields) {
      const box = element("div", undefined, "field");
      const selected = activeField();
      if (selected && selected.scope === f.scope && selected.field === f.field) {
        box.classList.add("highlight");
        details.open = true;
      }
      const pair = element("div", undefined, "pair");
      pair.append(
        cell("Earlier", Object.hasOwn(f, "before"), f.before),
        cell("Later", Object.hasOwn(f, "after"), f.after),
      );
      box.append(
        element(
          "div",
          (f.scope === "feature" ? "Feature · " : "") + f.field,
          "field-name",
        ),
        pair,
      );
      details.append(box);
    }
  } else {
    const added = row.kind === "added";
    details.append(
      cell(
        added ? "Later record" : "Earlier record",
        true,
        added ? row.after : row.before,
      ),
    );
  }
  // A filename or a user-supplied ID is never enough to create a public URL.
  if (showProofLinks() && /^ANN00[1-9]$/.test(row.id) && row.kind === "changed") {
    if (row.structure) summary.lastElementChild.append(element("span"," · "+row.structure));
    const links = element("div", undefined, "proof-links");
    const source = element("a", "2020 · "+row.id+" in Evidence Lab ↗");
    source.href = "https://coolcode.ca/evidencelab/?example="+row.id.toLowerCase()+"&page=2#proof";
    const later = element("a","2023 · PDF page 3 ↗");
    later.href = $("later-release").href;
    for (const link of [source,later]) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      links.append(link);
    }
    if (row.id === "ANN002")
      links.append(element("small","Anderson Brook has three rows on page 2. Evidence Lab shows the original page outside its paired directory."));
    details.append(links);
    details.open = true;
  }
  return details;
}
function displayColumns(meta) {
  const [left,right] = meta.map(m => new Set(m.fields));
  const shared = [...left].filter(name => right.has(name));
  for (const name of shared) {
    left.delete(name);
    right.delete(name);
  }
  $("columns").hidden = false;
  $("pair").disabled = false;
  const box = $("headers");
  box.replaceChildren();
  $("mapped").replaceChildren();
  for (const pair of pairs) {
    const [oldName,newName] = pair;
    left.delete(oldName);
    right.delete(newName);
    const remove = element("button","Undo pairing");
    remove.onclick = () => applyPairs(pairs.filter(p => p !== pair));
    const line = element("div",undefined,"actions");
    line.append(element("code",JSON.stringify(oldName)+" ↔ "+JSON.stringify(newName)),remove);
    $("mapped").append(line);
  }
  for (const [label, names] of [["Shared",shared],["Earlier only",[...left]],["Later only",[...right]]]) {
    if (!names.length) continue;
    const line = element("p");
    line.append(element("strong",label+" ("+names.length+")  "),
      element("code",names.map(name=>JSON.stringify(name)).join(" · ")));
    box.append(line);
  }
  if (meta[0].format === "GeoJSON") box.append(element("p","The top-level feature ID is separate from these properties."));
  const canPair = left.size && right.size && meta[0].format === "CSV";
  $("pairing").hidden = !canPair && !pairs.length;
  $("pair").parentElement.hidden = !canPair;
  if (canPair) {
    for (const [id,names] of [["left-field",left],["right-field",right]]) {
      $(id).replaceChildren();
      for (const name of names) $(id).add(new Option(name,name));
    }
  }
}
function applyPairs(next) {
  pairs = next;
  for (const button of $("pairing").querySelectorAll("button")) button.disabled = true;
  $("results").hidden = $("review").hidden = true;
  $("compare").disabled = $("key").disabled = $("second").disabled = true;
  ask("pair", {pairs});
  status("Checking paired columns…");
}
$("pair").onclick = () => applyPairs([...pairs,[$("left-field").value,$("right-field").value]]);

function checkSelection() {
  $("compare").disabled = true;
  $("results").hidden = $("review").hidden = true;
  if (!$("key").value) {
    sequence++;
    status("Choose a common key or pair differently named columns.");
    return;
  }
  status("Checking the selected key in both snapshots…");
  ask("check", {key:selectedKey()});
}

function renderCheck(data) {
  const review = $("review");
  review.hidden = false;
  review.replaceChildren();
  review.classList.toggle("problem", !!data.issues.length || !!data.warnings?.length);
  if (data.issues.length) {
    for (const issue of data.issues) {
      review.append(element("strong",issue.message));
      for (const {record,text} of issue.samples)
        review.append(element("pre","Record "+record+" · "+text));
    }
    status("Resolve the highlighted key issues before comparing.",true);
    return;
  }
  const caution = data.warnings.length > 0;
  if (caution) {
    review.append(element("strong","These matches need a closer look"));
    for (const text of data.warnings) review.append(element("p",text));
    if (data.conflict) {
      const {field,example} = data.conflict;
      review.append(element("p","For key "+short(example.key)+", "+field+" went from "+
        short(example.earlier)+" to "+short(example.later)+"."));
    }
  } else {
    review.append(element("strong",fmt(data.matches)+" shared "+(data.matches===1 ? "key" : "keys")+" · No duplicates or missing IDs"));
  }
  if (data.alternative) {
    const {value,field,matches} = data.alternative;
    const use = element("button","Check "+field+" instead");
    use.type="button";
    use.id="try-alternative";
    use.onclick=()=>{
      $("key").value=value;
      $("second").value="";
      $("key").onchange();
      $("key").focus();
    };
    review.append(element("p",field+" is unique in each file and matches "+fmt(matches)+
      " rows. Check that the publisher keeps it with the same record."),use);
  }
  if (data.contrast) {
    const {field,selected,conflicts,matches}=data.contrast;
    review.append(element("p","If you used "+field+" instead, "+fmt(conflicts)+" of "+
      fmt(matches)+" matched pairs would have different "+selected+" values."));
  }
  if (!data.matches) review.append(element("p","No overlap. All rows will count as added or removed. Check the key and leading zeros."));
  else {
    const examples = element("details");
    examples.append(element("summary","Inspect sample matches"));
    for (const example of data.examples) {
      const pair = element("div", undefined, "pair");
      for (const side of ["earlier","later"]) {
        const {record,text} = example[side];
        const box = element("div",undefined,"value");
        box.append(element("small",side+" record "+record),element("pre",text));
        pair.append(box);
      }
      examples.append(element("strong","ID "+example.id),pair);
    }
    review.append(examples);
  }
  $("compare").disabled = caution;
  if (caution) {
    const ack = element("input");
    ack.type = "checkbox";
    ack.id = "accept-key";
    const label = element("label",undefined,"accept-key");
    label.append(ack," I’ve checked this key and want to use it anyway.");
    review.append(label);
    ack.onchange=()=>{
      $("compare").disabled = !ack.checked;
      $("results").hidden = true;
      if (!ack.checked) sequence++;
    };
  }
  status(caution ? "Check the key warning before comparing." : "Check the paired fields and key before comparing.");
}

function receive({ data }) {
  if (data.sequence !== sequence) return;
  if (data.type === "error") {
    status(data.message, true);
    $("results").hidden = true;
    return;
  }
  if (data.type === "loaded") {
    displayColumns(data.meta);
    const select = $("key");
    const previous = select.value;
    select.replaceChildren(new Option("Choose a stable ID…", ""));
    $("second").replaceChildren(new Option("Use one field", ""));
    for (const opt of data.keys) {
      const suffix = opt.priority===4 ? " · may be renumbered" :
        opt.unique === undefined ? "" : opt.unique ? " · unique in both" : " · check values";
      select.add(new Option(opt.label+suffix, opt.value));
      $("second").add(new Option(opt.label,opt.value));
    }
    select.disabled = !data.keys.length;
    $("second").disabled = false;
    $("second-field").hidden = data.keys.length < 2;
    select.value = data.keys.some(k=>k.value===previous) ? previous : data.preferred;
    data.meta.forEach(
      (m, i) =>
        ($(sides[i] + "-meta").textContent =
          (m.delimiter === "\t" ? "TSV" : m.format) +
          " · " +
          m.count.toLocaleString() +
          " records · " +
          (m.release ? m.release.title : "file modified " + m.fileModified.slice(0, 10) + " UTC")),
    );
    select.onchange();
  } else if (data.type === "checked") {
    renderCheck(data);
  } else if (data.type === "summary") {
    $("results").hidden = false;
    $("result-heading").focus({preventScroll:true});
    $("results").scrollIntoView({block:"start"});
    $("proof-guide").hidden = !showProofLinks();
    $("result-key").textContent = "Matched by "+[$("key"),$("second")].filter(s=>s.value)
      .map(s=>s.value==="@id"?"Feature ID":s.value.slice(9)).join(" + ")+
      (pairs.length ? " · Paired columns use earlier names." : "");
    $("compare").disabled = false;
    const box=$("result-review");
    box.replaceChildren();
    const fields=data.exportFields.join(", ");
    const ignored=data.ignoredExportFields.length>0;
    for (const warning of data.keyReview.warnings) box.append(element("p",warning,"error"));
    if (data.exportFields.length) {
      if (data.exportOnly) {
        const note = fmt(data.exportOnly)+(data.exportOnly===1 ? " matched record differs" : " matched records differ")+
          " only in these fields — "+fields+".";
        box.append(element("strong",note));
      }
      box.append(element("p",ignored ?
        "Changes to "+fields+" on matched records are excluded from these results and downloads." :
        "Changes to "+fields+" are included. These numbers can change on export."));
      const toggle=element("button",ignored ? "Include all fields" : "Exclude changes to "+fields);
      toggle.id="toggle-export";
      toggle.onclick=()=>runComparison(!ignored);
      box.append(toggle);
    }
    box.hidden=!box.childElementCount;
    editColumns = data.edited;
    identical = !(data.counts.changed || data.counts.removed || data.counts.added);
    const filter = $("field-filter");
    filter.replaceChildren(new Option("Any field", ""));
    editColumns.forEach(({scope, field, count}, index) => {
      const label = (scope === "feature" ? "Feature · " : "") + field;
      filter.add(new Option(label + " (" + fmt(count) + ")", String(index)));
    });
    $("field-control").hidden = !editColumns.length;
    $("stats").replaceChildren(
      ...Object.entries(data.counts).map(([kind, count]) => {
        const button = kind !== "unchanged";
        const box = element(button ? "button" : "div", undefined, "stat " + kind);
        if (button) {
          box.type = "button";
          box.dataset.kind = kind;
          box.setAttribute("aria-controls", "entries");
          box.onclick = () => {
            $("kind").value = $("kind").value === kind ? "all" : kind;
            $("kind").onchange();
          };
        }
        box.append(
          element("strong", count.toLocaleString()),
          element("small", kind),
        );
        return box;
      }),
    );
    $("kind").value = "all";
    $("search").value = "";
    start = 0;
    page();
    status("Comparison complete. Both files were processed locally.");
  } else if (data.type === "page") {
    $("entries").replaceChildren(...data.rows.map(drawRow));
    $("entries").setAttribute("aria-busy", "false");
    $("csv").disabled = $("json").disabled = $("toggle-rows").disabled = false;
    $("no-edits").hidden = data.total > 0;
    $("no-edits").textContent = identical
      ? "No differences under the current comparison settings."
      : "No changes match these filters. Clear filters to see all changes.";
    updateExpand();
    if (jumpAfterPage && data.total) {
      $("entries").firstElementChild.querySelector("summary").focus({preventScroll:true});
      $("entries").scrollIntoView({block:"start"});
    }
    $("range").textContent = data.total
      ? start +
        1 +
        "–" +
        Math.min(start + size, data.total) +
        " of " +
        data.total.toLocaleString()
      : "No matching changes";
    $("prev").disabled = start === 0;
    $("next").disabled = start + size >= data.total;
  } else if (data.type === "download") {
    const url = URL.createObjectURL(data.blob),
      a = element("a");
    a.href = url;
    a.download = "dataset-diff." + data.format;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
function reload() {
  worker?.terminate();
  pairs = [];
  $("exercise").hidden = true;
  editColumns = [];
  $("field-filter").replaceChildren();
  $("stats").replaceChildren();
  $("result-review").replaceChildren();
  $("swap").hidden = !chosen.every(Boolean) || chosen.some(f => releaseSources.has(f));
  for (const id of ["headers","mapped","review","entries","left-field","right-field","second","result-key"])
    $(id).replaceChildren();
  $("search").value = "";
  $("columns").hidden = $("review").hidden = $("second-field").hidden = true;
  sequence++;
  $("results").hidden = true;
  $("key").replaceChildren(new Option("Choose two snapshots first", ""));
  $("key").disabled = true;
  $("compare").disabled = true;
  sides.forEach((s, i) => {
    $(s + "-zone").classList.toggle("chosen", !!chosen[i]);
    $(s + "-name").textContent = chosen[i]?.name || "Choose or drop a file";
    $(s + "-meta").textContent = "CSV, TSV or GeoJSON · up to 32 MiB";
  });
  if (!chosen.every(Boolean)) {
    status(
      chosen.some(Boolean)
        ? "Choose the other snapshot to continue."
        : "Your files stay in this browser tab.",
    );
    return;
  }
  worker = new Worker(new URL("./worker.mjs", import.meta.url), {
    type: "module",
  });
  worker.onmessage = receive;
  worker.onerror = () =>
    status(
      "The comparison worker stopped. Reopen your files and try again.",
      true,
    );
  ask("load", { files: chosen, releases: chosen.map(file => releaseSources.get(file) ?? null) });
  status("Reading both snapshots locally…");
}
sides.forEach((s, i) => {
  const input = $(s + "-file"),
    zone = $(s + "-zone");
  input.onchange = () => {
    if (input.files[0]) {
      chosen[i] = input.files[0];
      reload();
    }
  };
  zone.ondragover = (e) => {
    e.preventDefault();
    zone.classList.add("drag");
  };
  zone.ondragleave = () => zone.classList.remove("drag");
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove("drag");
    if (e.dataTransfer.files.length === 1) {
      input.value = "";
      chosen[i] = e.dataTransfer.files[0];
      reload();
    } else status("Drop one file in each snapshot slot.", true);
  };
});
$("swap").onclick = () => {
  sides.forEach(s => $(s + "-file").value = "");
  chosen.reverse();
  reload();
  status("Swapped snapshots. Recheck any column pairs and keys.");
};
$("key").onchange = () => {
  for (const option of $("second").options)
    option.disabled = !!option.value && option.value === $("key").value;
  if ($("second").value === $("key").value) $("second").value = "";
  checkSelection();
};
$("second").onchange = checkSelection;
$("compare").onclick = () => runComparison(false);
function runComparison(ignoreExportIds) {
  $("results").hidden = true;
  $("compare").disabled = true;
  status("Comparing records…");
  ask("compare", { key: selectedKey(), ignoreExportIds });
}
function filterRows() {
  start = 0;
  page();
}
$("search").oninput = filterRows;
$("kind").onchange = () => {
  if ($("kind").value !== "changed") $("field-filter").value = "";
  filterRows();
};
$("field-filter").onchange = () => {
  if (activeField()) $("kind").value = "changed";
  filterRows();
};
$("clear-filters").onclick = () => {
  $("search").value = $("field-filter").value = "";
  $("kind").value = "all";
  filterRows();
  $("kind").focus();
};
$("prev").onclick = () => {
  start = Math.max(0, start - size);
  page(true);
};
$("next").onclick = () => {
  start += size;
  page(true);
};
for (const format of ["csv", "json"])
  $(format).onclick = () => ask("export", { format });
$("clear").onclick = () => {
  chosen.fill(null);
  sides.forEach((s) => ($(s + "-file").value = ""));
  reload();
};
// Local, fictional teaching example. No third-party code or saved downloads.
$("parking-demo").onclick = () => {
  const sample = [
    "1,BP-A,Open\n2,BP-B,Open\n3,BP-C,Open\n4,BP-D,Closed",
    "1,BP-B,Closed\n2,BP-C,Open\n3,BP-D,Closed\n4,BP-A,Open",
  ];
  sides.forEach((side,i)=>{
    $(side+"-file").value="";
    const file=new File(["_id,ID,status\n"+sample[i]],"bike-racks-"+(i+1)+".csv",{type:"text/csv"});
    chosen[i]=file;
    releaseSources.set(file,{title:"Fictional bike rack example"});
  });
  reload();
  showColumns("Four fictional bike racks moved to new rows. Match on ID, then exclude changes to _id to find the one status change.");
};
const editions = [
  { year: 2020, title: "2020-00906-TIR, PDF page 2", url: "https://openinformation.novascotia.ca/d/8psg-54u5" },
  { year: 2023, title: "2023-01020-DPW, PDF page 3", url: "https://openinformation.novascotia.ca/d/5twe-uvhv" },
];

$("bridge-editions").onclick = async () => {
  const ticket = sequence;
  const button = $("bridge-editions");
  button.disabled = true;
  status("Opening both bridge inspection extracts…");
  try {
    const files = await Promise.all(editions.map(async edition => {
      const name = `Annapolis-Level-1-${edition.year}.csv`;
      const response = await fetch("./inspections/" + name);
      if (!response.ok) throw Error("The inspection extracts could not be loaded. Try again or choose two files.");
      const file = new File([await response.blob()], name, { type: "text/csv" });
      releaseSources.set(file, edition);
      return file;
    }));
    if (sequence !== ticket) return;
    sides.forEach(s => $(s + "-file").value = "");
    chosen.splice(0, chosen.length, ...files);
    reload();
    showColumns("Match the nine Annapolis County bridges by record_id. Look for changed Level 1 ratings between the 2020 and 2023 releases.");
  } catch (error) {
    if (sequence === ticket) status(error.message, true);
  } finally {
    button.disabled = false;
  }
};

if (new URLSearchParams(location.search).get("example")==="bike-racks") $("parking-demo").click();
