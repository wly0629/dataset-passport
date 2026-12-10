import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compile, makeEvidenceAction, runPassport } from "../runtime.mjs";

const read = async (file) => JSON.parse(await readFile(new URL("../" + file, import.meta.url), "utf8"));
const [manifest, graph, catalogue] = await Promise.all([
  read("agent-manifest.json"), read("passport.network.json"), read("data/catalog.json")
]);
const network = compile(manifest, graph);
const queue = catalogue.find(record => record.id === "queue-lab");
const known = {field:"origin",value:queue.fields.origin,anchor:"record-origin"};
const missing = ["license","coverage"].map(field=>({field,value:null,anchor:"dataset-record"}));
const ask = (inquiry, records = catalogue, dataset = queue.id) =>
  runPassport(network, {dataset,inquiry}, makeEvidenceAction(records));

test("answers both source and missing-field requests in either order", () => {
  for (const inquiry of [
    "Where did the data come from, and which fields are missing?",
    "Which fields are missing? Where did the data come from?",
    "Show the origin and missing fields."
  ]) {
    assert.deepEqual(ask(inquiry), {status:"evidence",findings:[known,...missing]}, inquiry);
  }
});

test("leaves source-only, gap-only and out-of-scope results unchanged", () => {
  assert.deepEqual(ask("Where did the data come from?"), {status:"evidence",findings:[known]});
  for (const inquiry of ["Which fields are missing?", "Are source and license fields missing?"]) {
    assert.deepEqual(ask(inquiry), {status:"gap_check",findings:missing});
  }
  assert.deepEqual(ask("Which fields are missing?",catalogue,"meter-lab"), {status:"gap_check",findings:[]});
  assert.deepEqual(ask("What's for dinner?"), {status:"out_of_scope",findings:[]});
});

test("reports unknown rather than fabricating source evidence", () => {
  const reply = ask("Where did the data come from, and which fields are missing?", [
    {...queue,fields:{}}
  ]);
  assert.deepEqual(reply.findings.map(f=>f.field),["origin","license","fit","coverage"]);
  assert.ok(reply.findings.every(f=>f.value===null && f.anchor==="dataset-record"));
});
