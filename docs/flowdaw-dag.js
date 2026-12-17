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
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.FlowDAWDag = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var MAX_NODES = 512, MAX_INPUTS = 16, MAX_ID = 64;

  function isPlainObject(x) {
    return !!x && typeof x === "object" && !Array.isArray(x);
  }
  function finiteParams(obj, path, errors, depth) {
    if (depth > 4) { errors.push(path + ": params nested too deep"); return; }
    for (var k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      var v = obj[k];
      if (typeof v === "number" && !isFinite(v)) errors.push(path + "." + k + ": non-finite number");
      else if (isPlainObject(v)) finiteParams(v, path + "." + k, errors, depth + 1);
      else if (Array.isArray(v)) {
        for (var i = 0; i < v.length; i++)
          if (typeof v[i] === "number" && !isFinite(v[i])) errors.push(path + "." + k + "[" + i + "]: non-finite number");
      }
    }
  }

  function planDag(graph, opts) {
    var errors = [];
    var fail = function () {
      return { ok: false, errors: errors, order: [], layers: [], startSamples: {}, criticalLatencySamples: 0 };
    };
    if (!isPlainObject(graph)) { errors.push("graph: not an object"); return fail(); }
    if (typeof graph.version !== "string" || !graph.version) errors.push("version: missing string");
    if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) {
      errors.push("nodes: missing or empty array"); return fail();
    }
    if (graph.nodes.length > MAX_NODES) errors.push("nodes: exceeds cap " + MAX_NODES);
    var allowed = opts && Array.isArray(opts.allowedTypes) ? opts.allowedTypes : null;
    var byId = {}, indexOf = {};
    graph.nodes.forEach(function (n, i) {
      var at = "nodes[" + i + "]";
      if (!isPlainObject(n)) { errors.push(at + ": not an object"); return; }
      if (typeof n.id !== "string" || !n.id || n.id.length > MAX_ID) { errors.push(at + ".id: invalid"); return; }
      if (byId[n.id]) errors.push(at + ".id: duplicate '" + n.id + "'");
      byId[n.id] = n; indexOf[n.id] = i;
      if (typeof n.type !== "string" || !n.type) errors.push(at + ".type: missing string");
      else if (allowed && allowed.indexOf(n.type) < 0) errors.push(at + ".type: '" + n.type + "' not allowed");
      if (!isPlainObject(n.params)) errors.push(at + ".params: not an object");
      else {
        finiteParams(n.params, at + ".params", errors, 0);
        var lat = n.params.latencySamples;
        if (lat !== undefined && (typeof lat !== "number" || !isFinite(lat) || lat < 0))
          errors.push(at + ".params.latencySamples: must be finite >= 0");
      }
      if (!Array.isArray(n.inputs)) { errors.push(at + ".inputs: not an array"); return; }
      if (n.inputs.length > MAX_INPUTS) errors.push(at + ".inputs: exceeds cap " + MAX_INPUTS);
      var seen = {};
      n.inputs.forEach(function (inp) {
        if (typeof inp !== "string" || !inp) errors.push(at + ".inputs: invalid entry");
        else if (inp === n.id) errors.push(at + ".inputs: self-loop '" + inp + "'");
        else if (seen[inp]) errors.push(at + ".inputs: duplicate '" + inp + "'");
        seen[inp] = true;
      });
    });
    graph.nodes.forEach(function (n, i) {
      if (!isPlainObject(n) || !Array.isArray(n.inputs)) return;
      n.inputs.forEach(function (inp) {
        if (typeof inp === "string" && inp && !byId[inp])
          errors.push("nodes[" + i + "].inputs: unknown node '" + inp + "'");
      });
    });
    if (errors.length) return fail();

    // Kahn topological sort, input-order tie-break (deterministic).
    var indeg = {}, children = {};
    graph.nodes.forEach(function (n) { indeg[n.id] = n.inputs.length; children[n.id] = []; });
    graph.nodes.forEach(function (n) {
      n.inputs.forEach(function (inp) { children[inp].push(n.id); });
    });
    var ready = graph.nodes.filter(function (n) { return indeg[n.id] === 0; })
      .map(function (n) { return n.id; });
    var order = [], depth = {}, start = {};
    graph.nodes.forEach(function (n) { depth[n.id] = 0; start[n.id] = 0; });
    while (ready.length) {
      ready.sort(function (a, b) { return indexOf[a] - indexOf[b]; });
      var id = ready.shift();
      order.push(id);
      var lat = byId[id].params.latencySamples || 0;
      children[id].forEach(function (c) {
        if (depth[id] + 1 > depth[c]) depth[c] = depth[id] + 1;
        if (start[id] + lat > start[c]) start[c] = start[id] + lat;
        if (--indeg[c] === 0) ready.push(c);
      });
    }
    if (order.length !== graph.nodes.length) {
      var inCycle = graph.nodes.map(function (n) { return n.id; })
        .filter(function (id) { return order.indexOf(id) < 0; });
      errors.push("cycle: nodes in or downstream of a cycle: " + inCycle.join(","));
      return fail();
    }
    var layers = [];
    order.forEach(function (id) {
      if (!layers[depth[id]]) layers[depth[id]] = [];
      layers[depth[id]].push(id);
    });
    var critical = 0;
    order.forEach(function (id) {
      var end = start[id] + (byId[id].params.latencySamples || 0);
      if (end > critical) critical = end;
    });
    return { ok: true, errors: [], order: order, layers: layers,
             startSamples: start, criticalLatencySamples: critical };
  }

  return { planDag: planDag, validateDag: planDag, VERSION: "1.0.0" };
});
