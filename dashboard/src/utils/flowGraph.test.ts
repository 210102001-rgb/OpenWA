// Unit tests for the flow-canvas graph logic (flowGraph.ts). The validation
// cases mirror the backend's whole-definition rules (flow-validation.ts):
// condition needs its true/false pair, polls hold 2–12 options, every node
// must be reachable from start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addNode,
  buildSimulatePayload,
  canConnect,
  connect,
  definitionFromGraph,
  edgePath,
  extractErrorNodeId,
  graphFromDefinition,
  initialDefinition,
  moveNode,
  outputHandles,
  parseExitKeywords,
  removeEdge,
  removeNode,
  triggerSummary,
  updateNodeData,
  validateGraph,
  type EditorGraph,
} from './flowGraph.ts';

function baseGraph(): EditorGraph {
  return graphFromDefinition(initialDefinition());
}

test('initial definition is start(anyMessage) wired to end and validates clean', () => {
  const graph = baseGraph();
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
  assert.deepEqual(validateGraph(graph), []);
  const summary = triggerSummary(initialDefinition());
  assert.equal(summary.kind, 'any');
});

test('addNode refuses a second start and ids stay unique', () => {
  const graph = baseGraph();
  const refused = addNode(graph, 'start');
  assert.equal(refused.nodeId, null);
  assert.equal(refused.graph.nodes.length, 2);

  const first = addNode(graph, 'send_text');
  const second = addNode(first.graph, 'send_text');
  assert.equal(first.nodeId, 'send_text_1');
  assert.equal(second.nodeId, 'send_text_2');
});

test('removeNode drops incident edges and protects start', () => {
  const graph = baseGraph();
  assert.equal(removeNode(graph, 'start'), graph);

  const withoutEnd = removeNode(graph, 'end');
  assert.equal(withoutEnd.nodes.length, 1);
  assert.equal(withoutEnd.edges.length, 0);
});

test('moveNode and updateNodeData patch only the target node', () => {
  const graph = baseGraph();
  const moved = moveNode(graph, 'end', 500, 260);
  assert.deepEqual(
    moved.nodes.map(node => [node.id, node.x, node.y]),
    [
      ['start', 40, 120],
      ['end', 500, 260],
    ],
  );
  const patched = updateNodeData(moved, 'start', { anyMessage: false, filters: { conditions: [] } });
  assert.equal(patched.nodes[0].data.anyMessage, false);
  assert.equal(patched.nodes[1].data.anyMessage, undefined);
});

test('outputHandles exposes branch ports per type', () => {
  assert.deepEqual(outputHandles('condition'), ['true', 'false']);
  assert.deepEqual(outputHandles('wait_reply'), ['default', 'timeout']);
  assert.deepEqual(outputHandles('end'), []);
  assert.deepEqual(outputHandles('send_text'), ['default']);
});

test('canConnect refuses self loops, edges into start, and wrong handles', () => {
  const graph = baseGraph();
  assert.deepEqual(canConnect(graph, 'start', 'default', 'start'), { ok: false, reason: 'selfLoop' });
  assert.deepEqual(canConnect(graph, 'end', 'default', 'start'), { ok: false, reason: 'intoStart' });
  assert.deepEqual(canConnect(graph, 'end', 'default', 'end'), { ok: false, reason: 'selfLoop' });
  assert.deepEqual(canConnect(graph, 'start', 'true', 'end'), { ok: false, reason: 'badHandle' });
  assert.deepEqual(canConnect(graph, 'start', 'default', 'end'), { ok: true });
});

test('connect replaces the previous edge on the same handle', () => {
  let graph = baseGraph();
  const added = addNode(graph, 'send_text');
  graph = added.graph;
  graph = connect(graph, 'start', 'default', 'send_text_1');
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].target, 'send_text_1');

  graph = connect(graph, 'send_text_1', 'default', 'end');
  assert.equal(graph.edges.length, 2);
  graph = removeEdge(graph, graph.edges[1].id);
  assert.equal(graph.edges.length, 1);
});

test('serialization round-trips positions and prunes unused fields', () => {
  let graph = baseGraph();
  graph = updateNodeData(graph, 'start', {
    anyMessage: true,
    filters: { conditions: [{ field: 'body', operator: 'contains', value: 'menu' }] },
  });
  const definition = definitionFromGraph(graph);
  // anyMessage wins at runtime; the stored shape drops the filters (backend does the same).
  assert.deepEqual(definition.nodes[0].data, { anyMessage: true });
  assert.deepEqual(definition.nodes[0].position, { x: 40, y: 120 });
  // The default handle stays implicit on the wire.
  assert.equal(definition.edges[0].sourceHandle, undefined);

  const restored = graphFromDefinition(definition);
  assert.deepEqual(
    restored.nodes.map(node => [node.id, node.x, node.y]),
    graph.nodes.map(node => [node.id, node.x, node.y]),
  );
});

test('nodes without stored positions get a layered layout', () => {
  const graph = graphFromDefinition({
    nodes: [
      { id: 'start', type: 'start', data: { anyMessage: true } },
      { id: 'text', type: 'send_text', data: { text: 'halo' } },
      { id: 'end', type: 'end', data: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'text' },
      { id: 'e2', source: 'text', target: 'end' },
    ],
  });
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  assert.ok((byId.get('text')?.x ?? 0) > (byId.get('start')?.x ?? 0));
  assert.ok((byId.get('end')?.x ?? 0) > (byId.get('text')?.x ?? 0));
});

test('validateGraph flags a condition missing one branch edge', () => {
  let graph = baseGraph();
  graph = addNode(graph, 'condition').graph;
  graph = updateNodeData(graph, 'condition_1', { kind: 'poll_choice', value: 'Ya' });
  graph = connect(graph, 'start', 'default', 'condition_1');
  graph = connect(graph, 'condition_1', 'true', 'end');

  const errors = validateGraph(graph);
  assert.ok(errors.some(error => error.key === 'conditionEdges' && error.nodeId === 'condition_1'));
});

test('validateGraph flags poll option counts outside 2–12 and blank options', () => {
  let graph = baseGraph();
  graph = addNode(graph, 'send_poll').graph;
  graph = connect(graph, 'start', 'default', 'send_poll_1');
  graph = connect(graph, 'send_poll_1', 'default', 'end');

  graph = updateNodeData(graph, 'send_poll_1', { name: 'Pilih', options: ['Satu'] });
  assert.ok(validateGraph(graph).some(error => error.key === 'pollOptionsCount'));

  graph = updateNodeData(graph, 'send_poll_1', { name: 'Pilih', options: ['Satu', ''] });
  assert.ok(validateGraph(graph).some(error => error.key === 'pollOptionEmpty'));

  graph = updateNodeData(graph, 'send_poll_1', {
    name: 'Pilih',
    options: Array.from({ length: 13 }, (_, i) => `Opsi ${i + 1}`),
  });
  assert.ok(validateGraph(graph).some(error => error.key === 'pollOptionsCount'));

  graph = updateNodeData(graph, 'send_poll_1', { name: 'Pilih', options: ['Satu', 'Dua'] });
  assert.deepEqual(validateGraph(graph), []);
});

test('validateGraph flags unreachable nodes and a start without a trigger', () => {
  let graph = baseGraph();
  graph = addNode(graph, 'delay').graph;
  graph = updateNodeData(graph, 'start', {});
  const errors = validateGraph(graph);
  assert.ok(errors.some(error => error.key === 'startTrigger' && error.nodeId === 'start'));
  assert.ok(errors.some(error => error.key === 'unreachable' && error.nodeId === 'delay_1'));
});

test('validateGraph rejects reserved and malformed variable names', () => {
  let graph = baseGraph();
  graph = addNode(graph, 'wait_reply').graph;
  graph = connect(graph, 'start', 'default', 'wait_reply_1');
  graph = connect(graph, 'wait_reply_1', 'default', 'end');

  graph = updateNodeData(graph, 'wait_reply_1', { variable: 'name' });
  assert.ok(validateGraph(graph).some(error => error.key === 'variableReserved'));

  graph = updateNodeData(graph, 'wait_reply_1', { variable: '1jawaban' });
  assert.ok(validateGraph(graph).some(error => error.key === 'variableName'));

  graph = updateNodeData(graph, 'wait_reply_1', { variable: 'jawaban', timeoutMinutes: 0 });
  assert.ok(validateGraph(graph).some(error => error.key === 'waitTimeout'));
});

test('extractErrorNodeId pulls the offending node out of backend messages', () => {
  const graph = baseGraph();
  assert.equal(extractErrorNodeId("node 'send_text_9': send_text.text must not be empty"), 'send_text_9');
  assert.equal(extractErrorNodeId("condition node 'cond_1' needs exactly one 'true' and one 'false' edge"), 'cond_1');
  assert.equal(extractErrorNodeId('nodes unreachable from start: delay_1, end'), 'delay_1');
  assert.equal(extractErrorNodeId("edge 'e2' from condition 'cond_1' must use sourceHandle 'true'"), 'cond_1');
  assert.equal(extractErrorNodeId('definition must contain exactly one start node (found 0)'), null);
  // With a graph, ids that are not on the canvas are not highlighted.
  assert.equal(extractErrorNodeId("node 'ghost': boom", graph), null);
  assert.equal(extractErrorNodeId("node 'end': boom", graph), 'end');
});

test('edgePath bends horizontally between ports', () => {
  const path = edgePath({ x: 100, y: 50 }, { x: 300, y: 90 });
  assert.ok(path.startsWith('M 100 50 C'));
  assert.ok(path.endsWith('300 90'));
});

test('buildSimulatePayload trims rows, drops blank tail rows, keeps poll choices', () => {
  const built = buildSimulatePayload(
    [
      { text: ' menu ', pollChoice: '' },
      { text: 'ya', pollChoice: ' Setuju ' },
      { text: '', pollChoice: '' },
    ],
    ' Budi ',
    ' 62812 ',
  );
  assert.deepEqual(built, {
    payload: {
      messages: [
        { from: 'user', text: 'menu' },
        { from: 'user', text: 'ya', pollChoice: 'Setuju' },
      ],
      senderName: 'Budi',
      senderPhone: '62812',
    },
  });

  assert.deepEqual(buildSimulatePayload([{ text: ' ', pollChoice: '' }], '', ''), {
    errorKey: 'simulateNoMessages',
  });
  assert.deepEqual(
    buildSimulatePayload(
      [
        { text: 'menu', pollChoice: '' },
        { text: '', pollChoice: 'Ya' },
        { text: 'lanjut', pollChoice: '' },
      ],
      '',
      '',
    ),
    { errorKey: 'simulateEmptyMessage' },
  );
});

test('parseExitKeywords dedupes case-insensitively', () => {
  assert.deepEqual(parseExitKeywords('batal, Menu\nbatal,, keluar '), ['batal', 'Menu', 'keluar']);
});

test('triggerSummary reports filter triggers with their logic', () => {
  const summary = triggerSummary({
    nodes: [
      {
        id: 'start',
        type: 'start',
        data: {
          filters: {
            conditions: [{ field: 'body', operator: 'contains', value: ['harga'] }],
            logic: 'or',
          },
        },
      },
    ],
    edges: [],
  });
  assert.deepEqual(summary, { kind: 'filters', conditions: 1, logic: 'or' });
});
