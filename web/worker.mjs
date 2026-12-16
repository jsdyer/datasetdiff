import {
  MAX_BYTES,
  parseDataset,
  suggestedKeys,
  pairedSnapshot,
  checkKey,
  compare,
  changesCsv,
} from "./model.mjs";

let before, original, after, report, fileInfo, pairs;
async function load(file) {
  if (file.size > MAX_BYTES)
    throw Error(file.name + " exceeds the 32 MiB per-file limit.");
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    throw Error(file.name + " could not be read as UTF-8 text.");
  }
  return parseDataset(source, file.name);
}

self.onmessage = async ({ data }) => {
  const { action, sequence } = data;
  const send = (type, values) =>
    self.postMessage({ type, sequence, ...values });
  try {
    if (action === "load") {
      [before, original] = await Promise.all(data.files.map(load));
      fileInfo = data.files.map((file, index) => ({
        name: file.name,
        ...(data.releases?.[index]
          ? { release: data.releases[index] }
          : { fileModified: new Date(file.lastModified).toISOString() }),
      }));
    }
    if (action === "load" || action === "pair") {
      pairs = data.pairs ?? [];
      after = pairedSnapshot(before, original, pairs);
      report = null;
      send("loaded", {
        ...suggestedKeys(before, after),
        meta: [before, original].map((d, i) => ({
          ...fileInfo[i],
          format: d.format,
          delimiter: d.delimiter,
          fields: d.fields,
          count: d.rows.length,
        })),
      });
    } else if (action === "check") {
      send("checked", checkKey(before, after, data.key));
    } else if (action === "compare") {
      report = null;
      report = { ...compare(before, after, data.key, {ignoreExportIds:data.ignoreExportIds}), files: fileInfo };
      if (data.key === "property:record_id" && fileInfo.every(file=>file.release)) {
        const names = new Map(before.rows.map(({fields}) => [fields.record_id,fields.structure_name]));
        for (const change of report.changes) change.structure = names.get(change.id);
      }
      if (pairs.length) report.headerPairs = pairs;
      if (before.format === "CSV") report.delimiters = [before.delimiter, original.delimiter];
      const { counts, exportOnly, exportFields, ignoredExportFields, keyReview } = report;
      send("summary", { counts, exportOnly, exportFields, ignoredExportFields, keyReview });
    } else if (action === "page") {
      const filtered = report.changes.filter(
        (c) =>
          (data.kind === "all" || c.kind === data.kind) &&
          String(c.id).toLowerCase().includes(data.search.toLowerCase()),
      );
      send("page", {
        rows: filtered.slice(data.start, data.start + data.limit),
        total: filtered.length,
      });
    } else if (action === "export") {
      const csv = data.format === "csv";
      const content = csv
        ? changesCsv(report)
        : JSON.stringify(report, null, 2);
      send("download", {
        blob: new Blob([content], {
          type: csv ? "text/csv;charset=utf-8" : "application/json",
        }),
        format: data.format,
      });
    }
  } catch (error) {
    send("error", { message: error.message });
  }
};
