import {loadNetwork, makeEvidenceAction, runPassport} from "./runtime.mjs";
const $ = s => document.querySelector(s);
const presets = [...document.querySelectorAll("[data-question]")];
const labels = {origin:"Data origin",license:"Declared terms",fit:"Intended use",coverage:"Coverage"};
const controls = [$("#question"),$("#ask"),...presets];
let datasets, selected, network, action;
function node(tag,text,cls) {
  const e=document.createElement(tag);
  if (text) e.textContent=text;
  if (cls) e.className=cls;
  return e;
}
function status(message,error=false) {
  $("#status").textContent=message;
  $("#status").dataset.error=String(error);
}
function select(id) {
  selected=datasets.find(d=>d.id===id);
  for (const button of $("#datasets").children) button.setAttribute("aria-pressed",String(button.dataset.id===id));
  $("#dataset-code").textContent=`${selected.code} / ${selected.type.toUpperCase()}`;
  $("#dataset-title").textContent=selected.title;
  $("#dataset-summary").textContent=selected.summary;
  const fields=$("#fields"); fields.replaceChildren();
  for(const [key,label] of Object.entries(labels)) {
    const div=node("div"); div.id=`record-${key}`;
    div.append(node("dt",label),node("dd",Object.hasOwn(selected.fields,key) ? selected.fields[key] : "Not documented."));
    fields.append(div);
  }
  const table=node("table"), head=node("thead"), headings=node("tr"), body=node("tbody");
  for(const text of ["Time", selected.id==="meter-lab" ? "Energy (kWh)" : "Wait (min)"]) {
    const th=node("th",text); th.scope="col"; headings.append(th);
  }
  head.append(headings);
  for (const row of selected.rows) {
    const tr=node("tr");
    for (const value of row) tr.append(node("td",String(value)));
    body.append(tr);
  }
  table.append(head,body);
  $("#preview").replaceChildren(table);
  $("#rows").hidden=false;
  $("#findings").replaceChildren();
  $("#trace").hidden=true;
  $("#trace").open=false;
  status("Choose a preset or ask a question about this record.");
}
function inspect() {
  const list=$("#findings"), trace=$("#trace-list");
  list.replaceChildren(); trace.replaceChildren(); $("#trace").open=false;
  try {
    const result=runPassport(network,{dataset:selected.id,inquiry:$("#question").value},action,
      ({type,name})=>trace.append(node("li",`${type}: ${name}`)));
    $("#trace").hidden=false;
    if (result.status==="out_of_scope") return status("This inspector can check origin, stated terms, intended use, coverage, and missing fields. No evidence lookup was run.");
    const found=result.findings.filter(f=>f.value!==null).length;
    const missing=result.findings.length-found;
    status(result.status==="gap_check" && !missing
      ? "All four checked fields are documented in this record."
      : `${found} documented · ${missing} missing in the fields checked`);
    for(const finding of result.findings) {
      const known=finding.value!==null;
      const article=node("article",null,`finding ${known ? "known" : "missing"}`);
      const key=node("div"), body=node("div");
      key.append(node("h3",labels[finding.field]),node("span",known ? "On record" : "Missing","tag"));
      const a=node("a","View dataset record ↗");
      a.href=`#${finding.anchor}`;
      body.append(node("p",known ? finding.value : "This field is absent from the dataset record. Its value is unknown."),a);
      article.append(key,body); list.append(article);
    }
  } catch(err) {
    $("#trace").hidden=!trace.children.length;
    status(err.message,true);
  }
}
$("#question-form").addEventListener("submit", e=>{e.preventDefault();inspect();});
for (const button of presets) button.addEventListener("click",()=>{
  $("#question").value=button.dataset.question;
  $("#question-form").requestSubmit();
});
try {
  const [catalog,graph]=await Promise.all([
    fetch("./data/catalog.json",{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(5000)}).then(r=>{
      if(!r.ok)throw new Error("Could not load public evidence catalogue.");
      return r.json();
    }),loadNetwork(new URL("./",location.href).href)
  ]);
  datasets=catalog; network=graph; action=makeEvidenceAction(catalog);
  for (const d of datasets) {
    const b=node("button"); b.type="button"; b.dataset.id=d.id;
    b.append(node("small",d.code),node("strong",d.title),node("small",d.id==="meter-lab" ? "Example terms on record" : "Terms missing"));
    b.addEventListener("click",()=>select(d.id)); $("#datasets").append(b);
  }
  select(datasets[0].id); controls.forEach(c=>c.disabled=false);
} catch(err) {status(`Inspector unavailable: ${err.message}`,true);}

