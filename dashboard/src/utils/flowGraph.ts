// Pure flow-canvas logic for the Flow page: the editor graph model, node/edge
// operations, (de)serialization to the backend FlowDefinition, and a client-side
// mirror of the backend's whole-definition validation (src/modules/flow/flow-validation.ts)
// so common mistakes are caught before the round-trip. The backend stays the
// authority — its 400 message is shown verbatim and the offending node highlighted
// via extractErrorNodeId.
import type {
  FlowDefinition,
  FlowEdge,
  FlowNodeData,
  FlowNodeType,
  SimulateFlowPayload,
  WebhookFilters,
} from '../services/api';
import { MESSAGE_TEXT_MAX_LENGTH } from './sfcForms.ts';

/** Fixed canvas node box; port geometry derives from these constants. */
export const NODE_WIDTH = 188;
export const NODE_HEIGHT = 76;

export const FLOW_POLL_MIN_OPTIONS = 2;
export const FLOW_POLL_MAX_OPTIONS = 12;
export const FLOW_FORWARD_MAX_RECIPIENTS = 20;
export const FLOW_MAX_DELAY_SECONDS = 43_200;
export const FLOW_MAX_WAIT_MINUTES = 10_080;

const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,49}$/;
const RESERVED_VARIABLES = new Set(['name', 'sender']);

export interface EditorNode {
  id: string;
  type: FlowNodeType;
  x: number;
  y: number;
  data: FlowNodeData;
}

export interface EditorEdge {
  id: string;
  source: string;
  target: string;
  /** Normalized: 'default' | 'true' | 'false' | 'timeout'. */
  sourceHandle: string;
}

export interface EditorGraph {
  nodes: EditorNode[];
  edges: EditorEdge[];
}

export const normalizeHandle = (handle: string | undefined): string => handle ?? 'default';

/** Output handles a node type exposes on the canvas, top to bottom. */
export function outputHandles(type: FlowNodeType): string[] {
  if (type === 'end') return [];
  if (type === 'condition') return ['true', 'false'];
  if (type === 'wait_reply') return ['default', 'timeout'];
  return ['default'];
}

export function inputPort(node: EditorNode): { x: number; y: number } {
  return { x: node.x, y: node.y + NODE_HEIGHT / 2 };
}

export function outputPort(node: EditorNode, handle: string): { x: number; y: number } {
  const handles = outputHandles(node.type);
  const index = Math.max(0, handles.indexOf(handle));
  const y = handles.length <= 1 ? node.y + NODE_HEIGHT / 2 : node.y + NODE_HEIGHT * (index === 0 ? 0.32 : 0.68);
  return { x: node.x + NODE_WIDTH, y };
}

/** Cubic bezier from an output port to an input port (horizontal handles). */
export function edgePath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const bend = Math.max(40, Math.abs(to.x - from.x) / 2);
  return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
}

export function defaultNodeData(type: FlowNodeType): FlowNodeData {
  switch (type) {
    case 'start':
      return { anyMessage: true };
    case 'send_text':
      return { text: '' };
    case 'send_poll':
      return { name: '', options: ['', ''], allowMultipleAnswers: false };
    case 'wait_reply':
      return { variable: 'jawaban' };
    case 'condition':
      return { kind: 'variable', variable: '', operator: 'equals', value: '' };
    case 'delay':
      return { seconds: 5 };
    case 'set_variable':
      return { variable: '', value: '' };
    case 'forward':
      return { recipients: [] };
    case 'ai_reply':
      return {};
    case 'start_submission':
      return { formId: '' };
    case 'end':
      return {};
  }
}

export function nextNodeId(graph: EditorGraph, type: FlowNodeType): string {
  const taken = new Set(graph.nodes.map(node => node.id));
  let counter = 1;
  let candidate = `${type}_${counter}`;
  while (taken.has(candidate)) {
    counter += 1;
    candidate = `${type}_${counter}`;
  }
  return candidate;
}

function nextEdgeId(graph: EditorGraph): string {
  const taken = new Set(graph.edges.map(edge => edge.id));
  let counter = 1;
  let candidate = `edge_${counter}`;
  while (taken.has(candidate)) {
    counter += 1;
    candidate = `edge_${counter}`;
  }
  return candidate;
}

/** The definition a brand-new flow starts with: start (any message) wired to end. */
export function initialDefinition(): FlowDefinition {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 40, y: 120 }, data: { anyMessage: true } },
      { id: 'end', type: 'end', position: { x: 340, y: 120 }, data: {} },
    ],
    edges: [{ id: 'edge_1', source: 'start', target: 'end' }],
  };
}

/**
 * Add a node of `type`. A second start node is refused (the backend requires
 * exactly one). Without an explicit point the node lands in a cascade below the
 * existing graph so it never hides under another node.
 */
export function addNode(
  graph: EditorGraph,
  type: FlowNodeType,
  at?: { x: number; y: number },
): { graph: EditorGraph; nodeId: string | null } {
  if (type === 'start' && graph.nodes.some(node => node.type === 'start')) {
    return { graph, nodeId: null };
  }
  const id = nextNodeId(graph, type);
  const cascade = graph.nodes.length;
  const node: EditorNode = {
    id,
    type,
    x: at?.x ?? 80 + (cascade % 4) * 56,
    y: at?.y ?? 80 + cascade * 28,
    data: defaultNodeData(type),
  };
  return { graph: { ...graph, nodes: [...graph.nodes, node] }, nodeId: id };
}

/** Remove a node and its incident edges. The start node is protected. */
export function removeNode(graph: EditorGraph, nodeId: string): EditorGraph {
  const node = graph.nodes.find(entry => entry.id === nodeId);
  if (!node || node.type === 'start') return graph;
  return {
    nodes: graph.nodes.filter(entry => entry.id !== nodeId),
    edges: graph.edges.filter(edge => edge.source !== nodeId && edge.target !== nodeId),
  };
}

export function moveNode(graph: EditorGraph, nodeId: string, x: number, y: number): EditorGraph {
  return {
    ...graph,
    nodes: graph.nodes.map(node => (node.id === nodeId ? { ...node, x, y } : node)),
  };
}

export function updateNodeData(graph: EditorGraph, nodeId: string, data: FlowNodeData): EditorGraph {
  return {
    ...graph,
    nodes: graph.nodes.map(node => (node.id === nodeId ? { ...node, data } : node)),
  };
}

export type ConnectRefusal = 'missingNode' | 'selfLoop' | 'intoStart' | 'outOfEnd' | 'badHandle';

export function canConnect(
  graph: EditorGraph,
  sourceId: string,
  handle: string,
  targetId: string,
): { ok: true } | { ok: false; reason: ConnectRefusal } {
  const source = graph.nodes.find(node => node.id === sourceId);
  const target = graph.nodes.find(node => node.id === targetId);
  if (!source || !target) return { ok: false, reason: 'missingNode' };
  if (sourceId === targetId) return { ok: false, reason: 'selfLoop' };
  if (target.type === 'start') return { ok: false, reason: 'intoStart' };
  if (source.type === 'end') return { ok: false, reason: 'outOfEnd' };
  if (!outputHandles(source.type).includes(handle)) return { ok: false, reason: 'badHandle' };
  return { ok: true };
}

/**
 * Wire source+handle to target. Every handle carries at most one edge in a valid
 * definition, so connecting replaces the handle's previous edge instead of
 * stacking a second one the backend would reject.
 */
export function connect(graph: EditorGraph, sourceId: string, handle: string, targetId: string): EditorGraph {
  if (!canConnect(graph, sourceId, handle, targetId).ok) return graph;
  const kept = graph.edges.filter(edge => !(edge.source === sourceId && edge.sourceHandle === handle));
  const edge: EditorEdge = { id: nextEdgeId(graph), source: sourceId, target: targetId, sourceHandle: handle };
  return { ...graph, edges: [...kept, edge] };
}

export function removeEdge(graph: EditorGraph, edgeId: string): EditorGraph {
  return { ...graph, edges: graph.edges.filter(edge => edge.id !== edgeId) };
}

export function outgoingEdges(graph: EditorGraph, nodeId: string): EditorEdge[] {
  return graph.edges.filter(edge => edge.source === nodeId);
}

/** Layered left-to-right layout for nodes that arrive without a stored position. */
function autoLayout(nodes: EditorNode[], edges: EditorEdge[]): EditorNode[] {
  const start = nodes.find(node => node.type === 'start');
  const layerOf = new Map<string, number>();
  if (start) {
    layerOf.set(start.id, 0);
    const queue = [start.id];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const edge of edges) {
        if (edge.source === current && !layerOf.has(edge.target)) {
          layerOf.set(edge.target, (layerOf.get(current) ?? 0) + 1);
          queue.push(edge.target);
        }
      }
    }
  }
  const perLayer = new Map<number, number>();
  return nodes.map(node => {
    if (node.x !== 0 || node.y !== 0) return node;
    const layer = layerOf.get(node.id) ?? perLayer.size;
    const index = perLayer.get(layer) ?? 0;
    perLayer.set(layer, index + 1);
    return { ...node, x: 40 + layer * 280, y: 40 + index * 140 };
  });
}

export function graphFromDefinition(definition: FlowDefinition): EditorGraph {
  const nodes: EditorNode[] = definition.nodes.map(node => ({
    id: node.id,
    type: node.type,
    x: node.position?.x ?? 0,
    y: node.position?.y ?? 0,
    data: { ...(node.data ?? {}) },
  }));
  const edges: EditorEdge[] = definition.edges.map(edge => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: normalizeHandle(edge.sourceHandle),
  }));
  return { nodes: autoLayout(nodes, edges), edges };
}

const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

/** Drop fields the node's type does not use, so the stored shape says what runs. */
function cleanNodeData(node: EditorNode): FlowNodeData {
  const data = { ...node.data };
  switch (node.type) {
    case 'start':
      if (data.anyMessage === true) delete data.filters;
      else delete data.anyMessage;
      break;
    case 'send_poll':
      if (data.allowMultipleAnswers !== true) delete data.allowMultipleAnswers;
      break;
    case 'wait_reply':
      if (data.timeoutMinutes === undefined || data.timeoutMinutes === null) delete data.timeoutMinutes;
      break;
    case 'condition': {
      if (data.kind === 'variable') {
        delete data.filters;
      } else if (data.kind === 'keyword') {
        delete data.variable;
        delete data.operator;
        delete data.value;
        delete data.caseSensitive;
      } else if (data.kind === 'poll_choice') {
        delete data.variable;
        delete data.filters;
      }
      if (data.operator === 'equals') delete data.operator;
      if (data.caseSensitive !== true) delete data.caseSensitive;
      break;
    }
    case 'forward': {
      const recipients = Array.isArray(data.recipients) ? data.recipients.filter(entry => !isBlank(entry)) : [];
      if (recipients.length > 0) data.recipients = recipients;
      else delete data.recipients;
      if (isBlank(data.rotatorPoolId)) delete data.rotatorPoolId;
      break;
    }
    case 'ai_reply':
      if (isBlank(data.questionVariable)) delete data.questionVariable;
      if (isBlank(data.outputVariable)) delete data.outputVariable;
      break;
    case 'end':
      return {};
    default:
      break;
  }
  return data;
}

export function definitionFromGraph(graph: EditorGraph): FlowDefinition {
  const nodes = graph.nodes.map(node => ({
    id: node.id,
    type: node.type,
    position: { x: Math.round(node.x), y: Math.round(node.y) },
    data: cleanNodeData(node),
  }));
  const edges: FlowEdge[] = graph.edges.map(edge => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    ...(edge.sourceHandle !== 'default' ? { sourceHandle: edge.sourceHandle } : {}),
  }));
  return { nodes, edges };
}

export interface GraphError {
  /** i18n key suffix under flow.errors. */
  key: string;
  nodeId?: string;
}

function variableNameError(value: unknown): 'variableName' | 'variableReserved' | null {
  if (typeof value !== 'string' || !VARIABLE_NAME_PATTERN.test(value)) return 'variableName';
  if (RESERVED_VARIABLES.has(value)) return 'variableReserved';
  return null;
}

function filtersOf(data: FlowNodeData): WebhookFilters | undefined {
  const filters = data.filters as WebhookFilters | undefined;
  return filters && Array.isArray(filters.conditions) ? filters : undefined;
}

function validateNodeData(node: EditorNode, errors: GraphError[]): void {
  const data = node.data;
  const push = (key: string) => errors.push({ key, nodeId: node.id });
  switch (node.type) {
    case 'start': {
      const filters = filtersOf(data);
      if (data.anyMessage !== true && !(filters && filters.conditions.length > 0)) push('startTrigger');
      break;
    }
    case 'send_text':
      if (isBlank(data.text)) push('sendTextEmpty');
      else if (String(data.text).length > MESSAGE_TEXT_MAX_LENGTH) push('sendTextTooLong');
      break;
    case 'send_poll': {
      if (isBlank(data.name)) push('pollNameEmpty');
      const options = Array.isArray(data.options) ? data.options : [];
      if (options.length < FLOW_POLL_MIN_OPTIONS || options.length > FLOW_POLL_MAX_OPTIONS) push('pollOptionsCount');
      else if (options.some(option => isBlank(option) || String(option).length > 100)) push('pollOptionEmpty');
      break;
    }
    case 'wait_reply': {
      const nameError = variableNameError(data.variable);
      if (nameError) push(nameError);
      if (data.timeoutMinutes !== undefined && data.timeoutMinutes !== null) {
        const timeout = data.timeoutMinutes;
        if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > FLOW_MAX_WAIT_MINUTES)
          push('waitTimeout');
      }
      break;
    }
    case 'condition': {
      if (data.kind === 'variable') {
        const nameError = variableNameError(data.variable);
        if (nameError) push(nameError);
        if (typeof data.value !== 'string') push('conditionValue');
      } else if (data.kind === 'keyword') {
        const filters = filtersOf(data);
        if (!filters || filters.conditions.length === 0) push('conditionFilters');
      } else if (data.kind === 'poll_choice') {
        if (isBlank(data.value)) push('conditionValue');
      } else {
        push('conditionKind');
      }
      break;
    }
    case 'delay': {
      const seconds = data.seconds;
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 1 || seconds > FLOW_MAX_DELAY_SECONDS)
        push('delayRange');
      break;
    }
    case 'set_variable': {
      const nameError = variableNameError(data.variable);
      if (nameError) push(nameError);
      if (typeof data.value !== 'string') push('setVariableValue');
      break;
    }
    case 'forward': {
      const recipients = Array.isArray(data.recipients) ? data.recipients.filter(entry => !isBlank(entry)) : [];
      if (recipients.length > FLOW_FORWARD_MAX_RECIPIENTS) push('forwardTooMany');
      if (recipients.length === 0 && isBlank(data.rotatorPoolId)) push('forwardEmpty');
      break;
    }
    case 'ai_reply': {
      if (!isBlank(data.questionVariable)) {
        const nameError = variableNameError(data.questionVariable);
        if (nameError) push(nameError);
      }
      if (!isBlank(data.outputVariable)) {
        const nameError = variableNameError(data.outputVariable);
        if (nameError) push(nameError);
      }
      break;
    }
    case 'start_submission':
      if (isBlank(data.formId)) push('submissionForm');
      break;
    case 'end':
      break;
  }
}

/**
 * Client mirror of the backend's structural rules: one start with a trigger and
 * one outgoing edge, condition true/false pair, wait_reply reply edge, per-type
 * data checks, and reachability from start. The backend re-checks everything
 * (plus DB references), so a clean client result is necessary, not sufficient.
 */
export function validateGraph(graph: EditorGraph): GraphError[] {
  const errors: GraphError[] = [];
  const starts = graph.nodes.filter(node => node.type === 'start');
  if (starts.length === 0) errors.push({ key: 'startMissing' });
  if (starts.length > 1) errors.push({ key: 'startMultiple' });

  for (const node of graph.nodes) {
    const outgoing = outgoingEdges(graph, node.id);
    const count = (handle: string) => outgoing.filter(edge => edge.sourceHandle === handle).length;
    if (node.type === 'start' && count('default') !== 1) errors.push({ key: 'startOutgoing', nodeId: node.id });
    if (node.type === 'condition' && (count('true') !== 1 || count('false') !== 1))
      errors.push({ key: 'conditionEdges', nodeId: node.id });
    if (node.type === 'wait_reply') {
      if (count('default') !== 1) errors.push({ key: 'waitReplyEdge', nodeId: node.id });
      if (count('timeout') > 1) errors.push({ key: 'waitTimeoutEdge', nodeId: node.id });
    }
    if (node.type !== 'condition' && node.type !== 'wait_reply' && node.type !== 'start' && count('default') > 1)
      errors.push({ key: 'tooManyOutgoing', nodeId: node.id });
    validateNodeData(node, errors);
  }

  if (starts.length === 1) {
    const reachable = new Set<string>([starts[0].id]);
    const queue = [starts[0].id];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const edge of graph.edges) {
        if (edge.source === current && !reachable.has(edge.target)) {
          reachable.add(edge.target);
          queue.push(edge.target);
        }
      }
    }
    for (const node of graph.nodes) {
      if (!reachable.has(node.id)) errors.push({ key: 'unreachable', nodeId: node.id });
    }
  }

  return errors;
}

export interface TriggerSummary {
  kind: 'any' | 'filters' | 'none';
  conditions: number;
  logic: 'and' | 'or';
}

/** Compact trigger description for the flows table. */
export function triggerSummary(definition: FlowDefinition): TriggerSummary {
  const start = definition.nodes.find(node => node.type === 'start');
  const data = (start?.data ?? {}) as FlowNodeData;
  if (data.anyMessage === true) return { kind: 'any', conditions: 0, logic: 'and' };
  const filters = filtersOf(data);
  if (filters && filters.conditions.length > 0)
    return { kind: 'filters', conditions: filters.conditions.length, logic: filters.logic === 'or' ? 'or' : 'and' };
  return { kind: 'none', conditions: 0, logic: 'and' };
}

/**
 * Pull the first offending node id out of a backend 400 message so the canvas can
 * highlight it. Backend shapes: `node 'x': …`, `start node 'x' needs…`,
 * `condition node 'x' needs…`, `nodes unreachable from start: a, b`,
 * `edge 'e' from condition 'x'…`, `node id 'x' is duplicated`.
 */
export function extractErrorNodeId(message: string, graph?: EditorGraph): string | null {
  const known = graph ? new Set(graph.nodes.map(node => node.id)) : null;
  const accept = (id: string | undefined): string | null => (id && (!known || known.has(id)) ? id : null);

  const unreachable = message.match(/nodes unreachable from start:\s*([A-Za-z0-9_-]+)/);
  if (unreachable) {
    const id = accept(unreachable[1]);
    if (id) return id;
  }
  const patterns = [
    /node '([^']+)'/,
    /node id '([^']+)'/,
    /(?:start|condition|wait_reply) node '([^']+)'/,
    /from (?:condition|wait_reply) '([^']+)'/,
    /from '([^']+)' \(/,
    /point into the start node/,
  ];
  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match) {
      const id = accept(match[1]);
      if (id) return id;
    }
  }
  return null;
}

/** One-line node body text for the canvas (raw user content, truncated). */
export function nodeSummary(node: EditorNode): string {
  const data = node.data;
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  switch (node.type) {
    case 'start':
      return data.anyMessage === true ? '' : '';
    case 'send_text':
      return text(data.text);
    case 'send_poll':
      return text(data.name);
    case 'wait_reply':
      return text(data.variable) ? `{${text(data.variable)}}` : '';
    case 'condition': {
      if (data.kind === 'variable')
        return `${text(data.variable)} ${data.operator === 'contains' ? '~' : '='} ${text(data.value)}`.trim();
      if (data.kind === 'poll_choice') return text(data.value);
      return '';
    }
    case 'delay':
      return typeof data.seconds === 'number' ? `${data.seconds}s` : '';
    case 'set_variable':
      return text(data.variable) ? `{${text(data.variable)}} = ${text(data.value)}` : '';
    case 'forward': {
      const recipients = Array.isArray(data.recipients) ? data.recipients.filter(entry => !isBlank(entry)) : [];
      return recipients.length > 0 ? recipients.join(', ') : '';
    }
    case 'ai_reply':
      return text(data.outputVariable) ? `{${text(data.outputVariable)}}` : '';
    case 'start_submission':
      return text(data.formId);
    case 'end':
      return '';
  }
}

// ── Simulator ─────────────────────────────────────────────────────────

export interface SimulateRow {
  text: string;
  pollChoice: string;
}

export function emptySimulateRow(): SimulateRow {
  return { text: '', pollChoice: '' };
}

/**
 * Build the simulate payload from editor rows. Every row needs text (a poll
 * choice rides along on its message); blank trailing rows are dropped.
 */
export function buildSimulatePayload(
  rows: SimulateRow[],
  senderName: string,
  senderPhone: string,
): { payload: SimulateFlowPayload } | { errorKey: string } {
  const trimmed = rows.map(row => ({ text: row.text.trim(), pollChoice: row.pollChoice.trim() }));
  while (trimmed.length > 0 && trimmed[trimmed.length - 1].text === '' && trimmed[trimmed.length - 1].pollChoice === '')
    trimmed.pop();
  if (trimmed.length === 0) return { errorKey: 'simulateNoMessages' };
  if (trimmed.some(row => row.text === '')) return { errorKey: 'simulateEmptyMessage' };
  const payload: SimulateFlowPayload = {
    messages: trimmed.map(row => ({
      from: 'user' as const,
      text: row.text,
      ...(row.pollChoice ? { pollChoice: row.pollChoice } : {}),
    })),
    ...(senderName.trim() ? { senderName: senderName.trim() } : {}),
    ...(senderPhone.trim() ? { senderPhone: senderPhone.trim() } : {}),
  };
  return { payload };
}

/** Parse the exit-keywords editor text (comma/newline separated, deduped). */
export function parseExitKeywords(text: string): string[] {
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const part of text.split(/[\n,]/)) {
    const keyword = part.trim();
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }
  return keywords;
}
