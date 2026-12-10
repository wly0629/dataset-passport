const ROUTER = "browser://passport-rules";
const MODEL = "passport-rules-v1";
const pattern = /^[a-z][a-z0-9_]{0,59}$/;
const knownFields = Object.freeze({
  origin: /\b(origin|source|provenance|collect(?:ed|ion)?|generat\w*|where|real|synthetic)\b/i,
  license: /\b(licen[cs]\w*|rights|reuse|commercial\w*|publish\w*|permission|terms|redistribut\w*)\b/i,
  fit: /\b(suit\w*|use[ -]?case|use[ds]?|fit\w*|train\w*|forecast\w*|billing|staff\w*|limits?|commercial\w*)\b/i,
  coverage: /\b(coverage|scope|rows?|samples?|period|time ?zone|hours?|span)\b/i
});
const fieldNames = Object.keys(knownFields);
const noField = /\b(missing|unknown|gaps?|undocumented|incomplete|unknowns)\b/i;
const intentSeparator = /[?!;\n]+|(?:,\s*(?:and\s+)?|\band\s+|\.\s+)(?=(?:where|what|which|who|how|when|is|are|can|does|do|tell|show|check|list|describe|explain|report|include|give|identify|find|missing\s+fields?|(?:the\s+)?gaps?)\b)/i;
const summary = /^(?:(?:show|view|inspect) (?:me )?)?(?:the )?(?:dataset |data )?(?:passport|overview|summary)\??$/i;
const isObj = x => x !== null && typeof x === "object" && !Array.isArray(x);

async function json(url, fetcher, signal) {
  const r = await fetcher(url, {credentials:"omit", redirect:"error", signal});
  if (!r.ok) throw new Error(`Could not read ${new URL(url).pathname} (HTTP ${r.status}).`);
  const raw = await r.text();
  if (raw.length > 64_000) throw new Error("Artifact exceeds the 64 KB project limit.");
  return JSON.parse(raw);
}

export function compile(manifest, graph, name = "dataset_passport", remote = false) {
  if (!Array.isArray(manifest?.networks) || manifest.networks.length > 16)
    throw new Error("Invalid manifest.");
  const entries = manifest.networks.filter(x => x?.name === name);
  if (entries.length !== 1) throw new Error(`No unique network named ${name}.`);
  const entry = entries[0];
  if (typeof entry.hocon !== "string" || typeof entry.front_man !== "string" || !pattern.test(entry.front_man))
    throw new Error("Invalid network entry.");
  if (!remote && (manifest.llm_router?.base_url !== ROUTER || manifest.llm_router?.model !== MODEL))
    throw new Error("Unsupported default inference configuration.");
  if (manifest.coded_tools != null || !isObj(graph?.metadata) ||
      !Array.isArray(graph.tools) || graph.tools.length < 2 || graph.tools.length > 8)
    throw new Error("Unsupported or malformed graph.");
  const nodes = new Map();
  for (const n of graph.tools) {
    const s = n?.function?.parameters;
    if (!isObj(n) || typeof n.name !== "string" || !pattern.test(n.name) || nodes.has(n.name) || n.class != null || n.toolbox ||
        typeof n.function?.description !== "string" || !n.function.description.trim() ||
        typeof n.instructions !== "string" || !n.instructions.trim() ||
        !Array.isArray(n.tools) || n.tools.some(t => typeof t !== "string") ||
        s?.type !== "object" || !isObj(s.properties) ||
        Object.keys(s.properties).sort().join(",") !== "dataset,inquiry" ||
        !Array.isArray(s.required) || [...s.required].sort().join(",") !== "dataset,inquiry" ||
        s.properties.dataset?.type !== "string" || !Array.isArray(s.properties.dataset.enum) ||
        !s.properties.dataset.enum.length || s.properties.dataset.enum.some(id => typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id)) ||
        s.properties.inquiry?.type !== "string" || s.properties.inquiry.maxLength !== 240 ||
        n.sly_data != null || (n.allow != null && (!isObj(n.allow) ||
          Object.entries(n.allow).some(([k,v]) => !["to_downstream","from_downstream","to_upstream","to_tracing"].includes(k) ||
            !isObj(v) || Object.keys(v).join(",") !== "sly_data" || !Array.isArray(v.sly_data) || v.sly_data.length))))
      throw new Error(`Unsupported or duplicate agent: ${n?.name ?? "unnamed"}.`);
    nodes.set(n.name, n);
  }
  if (graph.tools[0].name !== entry.front_man)
    throw new Error("Invalid front agent.");
  const seen = new Set(), active = new Set();
  function walk(id) {
    if (active.has(id)) throw new Error("Graph cycle rejected.");
    if (seen.has(id)) return;
    const node = nodes.get(id);
    if (!node) throw new Error(`Unresolved agent: ${id}.`);
    active.add(id); node.tools.forEach(walk); active.delete(id); seen.add(id);
  }
  walk(entry.front_man);
  if (seen.size !== nodes.size) throw new Error("Graph has unreachable agents.");
  return {nodes, front:entry.front_man, name, model:MODEL};
}

export async function loadNetwork(base, {name="dataset_passport", callerOrigin=new URL(base).origin,
  allowOrigins=[], approve=async()=>false, fetcher=fetch}={}) {
  const resolved = new URL(base);
  if (!resolved.pathname.endsWith("/") || resolved.username || resolved.password || resolved.search || resolved.hash ||
      !(resolved.protocol === "https:" || (resolved.protocol === "http:" && resolved.hostname === "127.0.0.1")))
    throw new Error("Invalid publisher base URL.");
  const remote = resolved.origin !== callerOrigin;
  if (remote && !allowOrigins.includes(resolved.origin)) throw new Error("Origin denied by caller policy.");
  if (remote && await approve(resolved.origin) !== true) throw new Error("Origin not approved; no peer contact made.");
  const signal = AbortSignal.timeout(5000);
  const manifest = await json(new URL("agent-manifest.json",resolved).href, fetcher, signal);
  const entry = Array.isArray(manifest?.networks) && manifest.networks.find(n => n?.name === name);
  if (typeof entry?.hocon !== "string") throw new Error(`No published network named ${name}.`);
  const doc = new URL(entry.hocon,resolved);
  if (doc.origin !== resolved.origin || !doc.pathname.startsWith(resolved.pathname) || doc.search || doc.hash ||
      doc.username || doc.password || !doc.pathname.endsWith(".json"))
    throw new Error("Network artifact is outside the approved publisher directory.");
  const graph = await json(doc.href,fetcher,signal);
  return compile(manifest, graph, name, remote);
}

export function makeEvidenceAction(catalog) {
  if (!Array.isArray(catalog) || catalog.length > 12) throw new Error("Invalid evidence catalogue.");
  const records = new Map();
  for (const d of catalog) {
    if (!d || typeof d.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(d.id) || records.has(d.id) || !isObj(d.fields))
      throw new Error("Invalid or duplicate evidence record.");
    for (const [field, value] of Object.entries(d.fields)) {
      if (!fieldNames.includes(field) || typeof value !== "string" || !value.trim() || value.length > 500)
        throw new Error("Invalid evidence field.");
    }
    records.set(d.id, d.fields);
  }
  return Object.freeze({name:"lookup_evidence", effect:"read",
    description:"Read the selected public documentation fields; report absent fields without guessing.",
    inputSchema:{type:"object",properties:{dataset:{type:"string",enum:[...records.keys()]},
      fields:{type:"array",items:{type:"string",enum:fieldNames}}},required:["dataset","fields"],additionalProperties:false},
    execute({dataset,fields}) {
      if (!records.has(dataset) || !Array.isArray(fields) || fields.length < 1 || fields.length > fieldNames.length ||
          new Set(fields).size !== fields.length || fields.some(f => !fieldNames.includes(f)))
        throw new Error("Invalid evidence action input.");
      const record = records.get(dataset);
      return fields.map(field => ({field,value:Object.hasOwn(record,field) ? record[field] : null,
        anchor:Object.hasOwn(record,field) ? `record-${field}` : "dataset-record"}));
    }});
}

export function runPassport(net, args, action, onTrace=()=>{}, budget=4) {
  if (!Number.isInteger(budget) || budget < 0) throw new Error("Invalid invocation budget.");
  let remaining = Math.min(4, budget);
  const emit = (type,name) => {
    if (!(remaining-- > 0)) throw new Error("Invocation budget exceeded.");
    onTrace({type,name});
  };
  function agent(id, input) {
    const n = net.nodes.get(id);
    if (!n || !isObj(input) || Object.keys(input).sort().join(",") !== "dataset,inquiry" ||
        !n.function.parameters.properties.dataset.enum.includes(input.dataset) ||
        typeof input.inquiry !== "string" || !input.inquiry.trim() || input.inquiry.length > 240)
      throw new Error("Invalid invocation; choose a dataset and enter up to 240 characters.");
    emit("agent",id);
    if (n.tools.length === 1) return agent(n.tools[0], input);
    if (n.tools.length !== 0) throw new Error("This inference model only supports a single delegation path.");
    const wantsGaps = noField.test(input.inquiry);
    // A gap-check clause can name fields without requesting their known values.
    const evidenceQuery = wantsGaps ? input.inquiry.split(intentSeparator).filter(clause => !noField.test(clause)).join(" ") : input.inquiry;
    const requested = fieldNames.filter(field => knownFields[field].test(evidenceQuery));
    const fields = wantsGaps || summary.test(input.inquiry.trim()) ? fieldNames : requested;
    if (!fields.length) return {status:"out_of_scope",findings:[]};
    if (action?.name !== "lookup_evidence" || action.effect !== "read" || typeof action.execute !== "function")
      throw new Error("The registered read-only evidence action is unavailable.");
    emit("action",action.name);
    const result = action.execute({dataset:input.dataset,fields});
    const findings = wantsGaps ? result.filter(f => f.value === null || requested.includes(f.field)) : result;
    return {status:wantsGaps && !requested.length ? "gap_check" : "evidence",findings};
  }
  return agent(net.front, args);
}

