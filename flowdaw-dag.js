// FlowDAW JSON DAG routing — pure validator + execution planner.
// Browser + Node, zero dependencies, no DOM, no audio, no I/O.
//
// Origin: distilled 2026-12-17 from Manager-supplied godmode skills
// reference (JSON DAG schema idea). Corrections applied before code:
// a JSON schema alone is NOT a plugin-format compliance claim (a real
// WAM 2.0 plugin additionally needs a descriptor, a WebAudioModule
// constructor, a WamNode and a worklet processor); a schema also cannot
// express acyclicity, unique ids, or known inputs — so this module
// checks those itself and fails closed. Nothing here renders audio;
// wiring a plan to real nodes is a separate, separately-tested slice.
//
// planDag(graph, opts?) -> { ok, errors[], order[], layers[][],
//   startSamples{id->n}, criticalLatencySamples }
// Deterministic: ties broken by input order; input never mutated.
// Caps: 512 nodes, 16 inputs/node, id <= 64 chars (hostile-input bound).
// Hardened 2026-12-18: prototype-named ids ("__proto__", "toString")
// plan correctly via null-prototype maps; throwing getters/proxies
// fail closed instead of throwing; params are bounded (keys, array
// length, total entries, depth) and must be JSON-like finite values
// at any nesting; latencySamples capped at 2^31-1 so a 512-node
// critical path stays finite and exact (< 2^53); errors bounded.
 // 1.1.1: array lengths captured once + integer-validated (growing-
 // length proxy DoS / spoofed-length fail-open closed); param values
 // must be plain objects (Map/Set/Date/class instances rejected).
 // 1.1.2: top-level params plain-object check too. Honest red: a
 // live Proxy whose ownKeys trap returns a length-spoofed array-like
 // makes ANY JS enumeration (Object.keys/for-in/JSON) loop in the
 // engine before user code can bound it; input contract is
 // JSON-origin plain data. Throwing accessors fail closed; array
 // length spoofs are bounded (capturedLength).
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWDag = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var MAX_NODES = 512, MAX_INPUTS = 16, MAX_ID = 64;
  var MAX_VERSION = 32, MAX_TYPE = 64, MAX_ALLOWED = 256;
  var MAX_PARAM_KEYS = 128, MAX_PARAM_ARRAY = 1024, MAX_PARAM_ENTRIES = 1024;
  var MAX_LATENCY = 2147483647, MAX_ERRORS = 100;

  function isPlainObject(x) {
    return !!x && typeof x === "object" && !Array.isArray(x);
  }
  function nullMap() { return Object.create(null); }
  function isPlainParamsObject(x) {
    if (!isPlainObject(x)) return false;
    var proto = Object.getPrototypeOf(x);
    return proto === Object.prototype || proto === null;
  }
  // Capture an array length ONCE and validate it: a proxy whose
  // length grows per read must not hang the planner or bypass caps,
  // and a spoofed non-integer length must fail closed, not open.
  function capturedLength(arr, cap) {
    var len = arr.length;
    return (typeof len === "number" && isFinite(len) &&
            Math.floor(len) === len && len >= 0 && len <= cap) ? len : -1;
  }

  function planDag(graph, opts) {
    var errors = [];
    function pushErr(msg) {
      if (errors.length < MAX_ERRORS) errors.push(msg);
      else if (errors.length === MAX_ERRORS) errors.push("errors: truncated at " + MAX_ERRORS);
    }
    function fail() {
      return { ok: false, errors: errors, order: [], layers: [],
               startSamples: nullMap(), criticalLatencySamples: 0 };
    }
    try {
      return planInner(graph, opts, pushErr, fail, errors);
    } catch (e) {
      // Hostile accessor/proxy: fail closed, never throw to the caller.
      if (!errors.length) pushErr("graph: unreadable (hostile accessor)");
      return fail();
    }
  }

  function finiteParams(obj, path, pushErr, depth, budget) {
    if (depth > 4) { pushErr(path + ": params nested too deep"); return; }
    var keys = Object.keys(obj);
    if (keys.length > MAX_PARAM_KEYS) {
      pushErr(path + ": exceeds param key cap " + MAX_PARAM_KEYS); return;
    }
    for (var ki = 0; ki < keys.length; ki++) {
      if (--budget.left < 0) { pushErr(path + ": exceeds param entry cap " + MAX_PARAM_ENTRIES); return; }
      var k = keys[ki], v = obj[k];
      checkValue(v, path + "." + k, pushErr, depth, budget);
      if (budget.left < 0) return;
    }
  }
  function checkValue(v, path, pushErr, depth, budget) {
    var t = typeof v;
    if (t === "number") { if (!isFinite(v)) pushErr(path + ": non-finite number"); }
    else if (t === "string" || t === "boolean" || v === null || v === undefined) { /* JSON-like */ }
    else if (Array.isArray(v)) {
      if (depth > 4) { pushErr(path + ": params nested too deep"); return; }
      var vlen = capturedLength(v, MAX_PARAM_ARRAY);
      if (vlen < 0) { pushErr(path + ": exceeds param array cap " + MAX_PARAM_ARRAY); return; }
      for (var i = 0; i < vlen; i++) {
        if (--budget.left < 0) { pushErr(path + ": exceeds param entry cap " + MAX_PARAM_ENTRIES); return; }
        checkValue(v[i], path + "[" + i + "]", pushErr, depth + 1, budget);
        if (budget.left < 0) return;
      }
    }
    else if (isPlainParamsObject(v)) finiteParams(v, path, pushErr, depth + 1, budget);
    else pushErr(path + ": non-JSON value (" + t + ")");
  }

  function planInner(graph, opts, pushErr, fail, errors) {
    if (!isPlainObject(graph)) { pushErr("graph: not an object"); return fail(); }
    var version = graph.version;
    if (typeof version !== "string" || !version || version.length > MAX_VERSION)
      pushErr("version: missing string");
    var rawNodes = graph.nodes;
    if (!Array.isArray(rawNodes)) {
      pushErr("nodes: missing or empty array"); return fail();
    }
    var nodeCount = capturedLength(rawNodes, MAX_NODES);
    if (nodeCount === 0) { pushErr("nodes: missing or empty array"); return fail(); }
    if (nodeCount < 0) { pushErr("nodes: exceeds cap " + MAX_NODES); return fail(); }
    // Capture each node once; later reads use the captured records, so
    // a mutating getter cannot change the graph mid-plan.
    var nodes = [];
    for (var ni = 0; ni < nodeCount; ni++) nodes.push(rawNodes[ni]);

    var allowed = null;
    var rawAllowed = opts ? opts.allowedTypes : null;
    if (Array.isArray(rawAllowed)) {
      var allowedCount = capturedLength(rawAllowed, MAX_ALLOWED);
      if (allowedCount < 0) {
        pushErr("allowedTypes: exceeds cap " + MAX_ALLOWED); return fail();
      }
      allowed = nullMap();
      for (var ai = 0; ai < allowedCount; ai++)
        if (typeof rawAllowed[ai] === "string") allowed[rawAllowed[ai]] = true;
    }

    var byId = nullMap(), indexOf = nullMap(), recs = [];
    nodes.forEach(function (n, i) {
      var at = "nodes[" + i + "]";
      if (!isPlainObject(n)) { pushErr(at + ": not an object"); recs.push(null); return; }
      var id = n.id, type = n.type, params = n.params, inputs = n.inputs;
      var rec = { id: id, type: type, params: params, inputs: null, latency: 0 };
      recs.push(rec);
      if (typeof id !== "string" || !id || id.length > MAX_ID) { pushErr(at + ".id: invalid"); return; }
      if (byId[id]) pushErr(at + ".id: duplicate '" + id + "'");
      else { byId[id] = rec; indexOf[id] = i; }
      if (typeof type !== "string" || !type || type.length > MAX_TYPE) pushErr(at + ".type: missing string");
      else if (allowed && !allowed[type]) pushErr(at + ".type: '" + type + "' not allowed");
      if (!isPlainParamsObject(params)) pushErr(at + ".params: not an object");
      else {
        finiteParams(params, at + ".params", pushErr, 0, { left: MAX_PARAM_ENTRIES });
        var lat = params.latencySamples;
        if (lat !== undefined &&
            (typeof lat !== "number" || !isFinite(lat) || lat < 0 || lat > MAX_LATENCY))
          pushErr(at + ".params.latencySamples: must be finite >= 0");
        else if (typeof lat === "number") rec.latency = lat;
      }
      if (!Array.isArray(inputs)) { pushErr(at + ".inputs: not an array"); return; }
      var inputCount = capturedLength(inputs, MAX_INPUTS);
      if (inputCount < 0) {
        pushErr(at + ".inputs: exceeds cap " + MAX_INPUTS); return;
      }
      var captured = [], seen = nullMap();
      for (var ii = 0; ii < inputCount; ii++) {
        var inp = inputs[ii];
        captured.push(inp);
        if (typeof inp !== "string" || !inp) pushErr(at + ".inputs: invalid entry");
        else if (inp === id) pushErr(at + ".inputs: self-loop '" + inp + "'");
        else if (seen[inp]) pushErr(at + ".inputs: duplicate '" + inp + "'");
        if (typeof inp === "string") seen[inp] = true;
      }
      rec.inputs = captured;
    });
    recs.forEach(function (rec, i) {
      if (!rec || !rec.inputs) return;
      rec.inputs.forEach(function (inp) {
        if (typeof inp === "string" && inp && !byId[inp])
          pushErr("nodes[" + i + "].inputs: unknown node '" + inp + "'");
      });
    });
    if (errors.length) return fail();

    // Kahn topological sort, input-order tie-break (deterministic).
    var indeg = nullMap(), children = nullMap();
    recs.forEach(function (rec) { indeg[rec.id] = rec.inputs.length; children[rec.id] = []; });
    recs.forEach(function (rec) {
      rec.inputs.forEach(function (inp) { children[inp].push(rec.id); });
    });
    var ready = recs.filter(function (rec) { return indeg[rec.id] === 0; })
      .map(function (rec) { return rec.id; });
    var order = [], depth = nullMap(), start = nullMap();
    recs.forEach(function (rec) { depth[rec.id] = 0; start[rec.id] = 0; });
    while (ready.length) {
      ready.sort(function (a, b) { return indexOf[a] - indexOf[b]; });
      var id = ready.shift();
      order.push(id);
      var lat = byId[id].latency;
      children[id].forEach(function (c) {
        if (depth[id] + 1 > depth[c]) depth[c] = depth[id] + 1;
        if (start[id] + lat > start[c]) start[c] = start[id] + lat;
        if (--indeg[c] === 0) ready.push(c);
      });
    }
    if (order.length !== recs.length) {
      var inOrder = nullMap();
      order.forEach(function (oid) { inOrder[oid] = true; });
      var inCycle = recs.map(function (rec) { return rec.id; })
        .filter(function (cid) { return !inOrder[cid]; });
      pushErr("cycle: nodes in or downstream of a cycle: " + inCycle.join(","));
      return fail();
    }
    var layers = [];
    order.forEach(function (oid) {
      if (!layers[depth[oid]]) layers[depth[oid]] = [];
      layers[depth[oid]].push(oid);
    });
    var critical = 0;
    order.forEach(function (oid) {
      var end = start[oid] + byId[oid].latency;
      if (end > critical) critical = end;
    });
    return { ok: true, errors: [], order: order, layers: layers,
             startSamples: start, criticalLatencySamples: critical };
  }

  return { planDag: planDag, validateDag: planDag, VERSION: "1.1.2" };
});
