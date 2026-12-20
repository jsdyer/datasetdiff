import test from "node:test";
import assert from "node:assert/strict";
import {
  parseDataset,
  compare,
  keyOptions,
  changesCsv,
  propertyKey,
  FEATURE_ID,
} from "../web/model.mjs";

const csv = (text) => parseDataset(text, "sample.csv");
const geo = (features) =>
  parseDataset(
    JSON.stringify({ type: "FeatureCollection", features }),
    "sample.geojson",
  );
const feature = (id, properties, geometry = null) => ({
  type: "Feature",
  id,
  properties,
  geometry,
});
const key = propertyKey("id");

test("CSV honours BOM, escaped quotes, multiline fields, empty fields and text IDs", () => {
  const a = csv('\uFEFFid,v\r\n01,"a,""b""\nc"\r\n02,\r\n');
  assert.equal(a.rows[0].fields.v, 'a,"b"\nc');
  const b = csv("v,id\n,02\nnext,3\n");
  const diff = compare(a, b, key);
  assert.deepEqual(diff.counts, {
    added: 1,
    removed: 1,
    changed: 0,
    unchanged: 1,
  });
  assert.equal(diff.changes[0].id, "01");
});
test("reject invalid headers, quoting, widths and ambiguous matching", () => {
  for (const bad of ["a,a\nx,y", " ,x", "a,b\nx", 'id,v\n1,"bad', 'id\na"b'])
    assert.throws(() => csv(bad));
  assert.throws(
    () => compare(csv("id,v\n1,x\n1,y"), csv("id,v"), key),
    /repeats ID/,
  );
  assert.throws(
    () => compare(csv("id,v\n ,x"), csv("id,v"), key),
    /missing or invalid/,
  );
  assert.throws(() => compare(csv("other"), csv("id"), key), /no column/);
});
test("GeoJSON matches by ID and compares geometry, property presence, property names and types", () => {
  const a = geo([
    feature(
      5,
      { v: null, id: "attr", "@geometry": "x", nested: { a: 1, b: 2 } },
      { type: "Point", coordinates: [0, 1] },
    ),
  ]);
  const b = geo([
    feature(
      5,
      {
        v: "",
        id: "attr",
        "@geometry": "x",
        added: null,
        nested: { b: 2, a: 1 },
      },
      { type: "Point", coordinates: [1, 0] },
    ),
  ]);
  const c = compare(a, b, FEATURE_ID).changes[0];
  assert.deepEqual(
    c.fields.map((f) => [f.scope, f.field]),
    [
      ["property", "v"],
      ["property", "added"],
      ["feature", "geometry"],
    ],
  );
  assert.equal("before" in c.fields[1], false);
  assert.deepEqual(
    keyOptions(a, geo([]))
      .map((k) => k.value)
      .includes(propertyKey("v")),
    true,
  );
  assert.equal(
    compare(geo([feature("5", {})]), geo([feature(5, {})]), FEATURE_ID).counts
      .removed,
    1,
  );
  assert.throws(
    () =>
      parseDataset(
        '{"type":"FeatureCollection","features":[{"type":"Feature","id":999999999999999999,"properties":null,"geometry":null}]}',
      ),
    /safe precision/,
  );
});
test("schema and prototype-like properties compare safely and CSV exports are spreadsheet resistant", () => {
  const report = compare(
    csv("id,__proto__,old\n=x,1,a"),
    csv("id,__proto__,new\n=x,2,b"),
    key,
  );
  assert.deepEqual(
    report.changes[0].fields.map((f) => f.field),
    ["__proto__", "old", "new"],
  );
  const output = changesCsv(report);
  assert.match(output, /"'=x"/);
  assert.match(output, /__proto__/);
  assert.deepEqual(
    compare(csv("id,v\na,1\nb,2"), csv("v,id\n2,b\n1,a"), key).counts.unchanged,
    2,
  );
});

test("distinguishes null property sets and rejects malformed coordinates", () => {
  const r = compare(geo([feature(1, null)]), geo([feature(1, {})]), FEATURE_ID);
  assert.deepEqual(r.changes[0].fields, [
    { scope: "feature", field: "properties", before: null, after: {} },
  ]);
  assert.throws(
    () => geo([feature(1, {}, { type: "Point", coordinates: ["x", "y"] })]),
    /Invalid GeoJSON/,
  );
});

import {checkKey, pairedSnapshot, suggestedKeys} from "../web/model.mjs";

test("TSV quoted headers, multiline values, renamed key, zeroes and compound collisions", () => {
  const a = parseDataset('id\tlevel\t"name, note"\n01\t1\t"line\n1"\n01\t2\t"hi\tthere"\n1\t2\tb', "sample.tsv");
  const b = csv('code,level,"name, note"\n01,2,"hi\tthere"\n01,1,"line\n1"\n1,2,c');
  const mapped = pairedSnapshot(a,b,[["id","code"]]);
  assert.equal(a.delimiter,"\t");
  assert.equal(b.delimiter,",");
  assert.equal(b.fields[0],"code");
  assert.deepEqual(checkKey(a,mapped,key).issues.map(i=>i.samples.map(r=>r.record)),[[1,2],[1,2]]);
  const pair = [key,propertyKey("level")];
  assert.equal(checkKey(a,mapped,pair).matches,3);
  assert.deepEqual(compare(a,mapped,pair).counts,{added:0,removed:0,changed:1,unchanged:2});
  const duplicate = {...mapped, rows:[...mapped.rows, mapped.rows[1]]};
  assert.throws(()=>compare(a,duplicate,pair),/repeats ID/);
  assert.throws(()=>pairedSnapshot(a,b,[["id","level"]]),/distinct/);
  assert.equal(suggestedKeys(a,mapped).keys.find(k=>k.value===key).unique,false);
});
test("Compound identifiers use lossless tuples in JSON and CSV", () => {
  const a = csv('id,level,v\n"a,b",c,1\na,"b,c",2');
  const b = csv('id,level,v\n"a,b",c,2\na,"b,c",3');
  const report = compare(a,b,[key,propertyKey("level")]);
  assert.deepEqual(report.changes.map(c=>c.id),[["a,b","c"],["a","b,c"]]);
  assert.deepEqual(csv(changesCsv(report)).rows.map(r=>JSON.parse(r.fields.record_id)),
    [["a,b","c"],["a","b,c"]]);
});

test("unique row numbers can perfectly overlap while pairing different assets", () => {
  const a=csv('_id,OBJECTID,ID,status\n1,7,BP-A,open\n2,8,BP-B,open\n3,9,BP-C,open');
  const b=csv('_id,OBJECTID,ID,status\n1,8,BP-B,closed\n2,7,BP-A,open\n3,10,BP-C,open');
  const asset=propertyKey("ID"), row=propertyKey("_id");
  assert.equal(suggestedKeys(a,b).preferred,asset);
  const check=checkKey(a,b,row);
  assert.equal(check.matches,3);
  assert.equal(check.conflict.conflicts,2);
  assert.deepEqual(check.conflict.example,{key:"1",earlier:"BP-A",later:"BP-B"});
  assert.equal(check.alternative.value,asset);
  assert.equal(checkKey(a,b,asset).contrast.conflicts,2);
  assert.equal(checkKey(a,b,[row,asset]).warnings.length,1);
  const report=compare(a,b,asset);
  assert.equal(report.exportOnly,2);
  assert.equal(report.counts.changed,3);
  const filtered=compare(a,b,asset,{ignoreExportIds:true});
  assert.deepEqual(filtered.counts,{added:0,removed:0,changed:1,unchanged:2});
  assert.deepEqual(filtered.changes.map(c=>c.id),["BP-B"]);
  assert.deepEqual(filtered.changes[0].fields.map(f=>f.field),["status"]);
  assert.deepEqual(new Set(filtered.ignoredExportFields),new Set(["_id","OBJECTID"]));
  assert.equal(changesCsv(filtered).includes('"OBJECTID"'),false);
});
test("avoid recommending generated keys even alone, renamed, or in GeoJSON",()=>{
  for(const field of ["_id","OBJECTID","FID","ROW_NUMBER","OGC_FID"]) {
    const a=csv(field+",label\n1,A\n2,B");
    assert.equal(suggestedKeys(a,a).preferred,"");
    assert.ok(checkKey(a,a,propertyKey(field)).warnings.length);
  }
  const a=csv("ID\n1\n2");
  const b=pairedSnapshot(a,csv("_id\n1\n2"),[["ID","_id"]]);
  assert.equal(suggestedKeys(a,b).preferred,"");
  assert.ok(checkKey(a,b,propertyKey("ID")).warnings.length);
  const x=geo([feature(1,{asset_id:"A"}),feature(2,{asset_id:"B"})]);
  const y=geo([feature(2,{asset_id:"A"}),feature(1,{asset_id:"B"})]);
  assert.equal(suggestedKeys(x,y).preferred,propertyKey("asset_id"));
  assert.equal(checkKey(x,y,FEATURE_ID).conflict.conflicts,2);
  assert.equal(compare(x,y,propertyKey("asset_id"),{ignoreExportIds:true}).counts.changed,2);
});
test("never suppress additions, removals, or unrelated values",()=>{
  const a=csv("ID,_id,site\nA,1,one\nB,2,two"),b=csv("ID,_id,site\nB,1,two\nC,2,three");
  const r=compare(a,b,propertyKey("ID"),{ignoreExportIds:true});
  assert.deepEqual(r.counts,{added:1,removed:1,changed:0,unchanged:1});
  assert.equal(r.changes[0].before.fields._id,"1");
  assert.equal(r.changes[1].after.fields._id,"2");
  const duplicate=csv("ID,_id\nA,1\nA,2");
  assert.equal(checkKey(duplicate,duplicate,propertyKey("_id")).alternative,undefined);
});

import {editedFields, filterChanges} from "../web/model.mjs";

test("field counts and combinations filter matched edits without changing the report", () => {
  const a = csv("ID,status,year\nA,open,2020\nB,closed,2020\nC,open,2020");
  const b = csv("ID,status,year\nA,open,2021\nB,open,2021\nD,open,2021");
  const report = compare(a, b, propertyKey("ID"));
  const fields = editedFields(report.changes);
  assert.deepEqual(fields, [
    {scope:"property",field:"year",count:2},
    {scope:"property",field:"status",count:1},
  ]);
  const first = filterChanges(report.changes, {kind:"all",search:" b ",field:fields[0]});
  assert.deepEqual(first.map(x=>x.id),["B"]);
  assert.equal(first[0].fields.length,2);
  assert.equal(filterChanges(report.changes, {kind:"added",search:"",field:fields[1]}).length,0);
  assert.equal(report.changes.length,4);
});

test("distinguish property names from GeoJSON feature members, even for geometry", () => {
  const changes = [
    {id:0, kind:"changed", fields:[{scope:"feature",field:"geometry"}]},
    {id:1, kind:"changed", fields:[{scope:"property",field:"geometry"}]},
  ];
  const fields = editedFields(changes);
  assert.equal(fields.length,2);
  const field = fields.find(f=>f.scope==="feature");
  assert.deepEqual(filterChanges(changes, {kind:"changed", search:"",field}).map(row=>row.id), [0]);
  assert.deepEqual(editedFields([]), []);
});
