import { collectFilterErrors } from '../webhook/filters/filter-validation';
import { normalizePhone } from '../phonebook/phone.util';
import { MESSAGE_TEXT_MAX_LENGTH } from '../message/dto/send-message.dto';
import {
  FLOW_FORWARD_MAX_RECIPIENTS,
  FLOW_MAX_DELAY_SECONDS,
  FLOW_MAX_EDGES,
  FLOW_MAX_NODES,
  FLOW_MAX_WAIT_MINUTES,
  FLOW_NODE_TYPES,
  FLOW_POLL_MAX_OPTIONS,
  FLOW_POLL_MIN_OPTIONS,
  FlowDefinition,
  FlowEdge,
  FlowNode,
  FlowNodeType,
} from './flow-types';

/**
 * Whole-definition validation for flow writes. Pure (reference checks that need the DB —
 * rotator pool ownership, submission form existence — live in FlowService). Returns a
 * normalized definition (trimmed strings, normalized forward phones, default handles
 * made explicit) or throws a single Error listing every problem found, so the dashboard
 * can show them all at once. The service maps that Error to a 400.
 */

const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,49}$/;
/** Built-in substitution variables a flow may not overwrite. */
const RESERVED_VARIABLES = new Set(['name', 'sender']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function validateVariableName(value: unknown, where: string, errors: string[]): string | null {
  if (typeof value !== 'string' || !VARIABLE_NAME_PATTERN.test(value)) {
    errors.push(`${where} must be a variable name (letters, digits, underscore; max 50 chars)`);
    return null;
  }
  if (RESERVED_VARIABLES.has(value)) {
    errors.push(`${where} '${value}' is a reserved built-in variable`);
    return null;
  }
  return value;
}

function validateNodeData(node: FlowNode, errors: string[]): void {
  const where = `node '${node.id}'`;
  const data = isRecord(node.data) ? node.data : {};
  switch (node.type) {
    case 'start': {
      const anyMessage = data.anyMessage === true;
      const filterErrors = data.filters !== undefined ? collectFilterErrors(data.filters) : [];
      filterErrors.forEach(error => errors.push(`${where}: ${error}`));
      const hasFilters =
        isRecord(data.filters) && Array.isArray(data.filters.conditions) && data.filters.conditions.length > 0;
      if (!anyMessage && !hasFilters) {
        errors.push(`${where}: start trigger needs anyMessage=true or at least one filter condition`);
      }
      break;
    }
    case 'send_text': {
      if (typeof data.text !== 'string' || !data.text.trim()) {
        errors.push(`${where}: send_text.text must not be empty`);
      } else if (data.text.length > MESSAGE_TEXT_MAX_LENGTH) {
        errors.push(`${where}: send_text.text exceeds ${MESSAGE_TEXT_MAX_LENGTH} chars`);
      }
      break;
    }
    case 'send_poll': {
      if (typeof data.name !== 'string' || !data.name.trim()) {
        errors.push(`${where}: send_poll.name must not be empty`);
      } else if (data.name.length > 255) {
        errors.push(`${where}: send_poll.name exceeds 255 chars`);
      }
      const options = Array.isArray(data.options) ? data.options : [];
      if (options.length < FLOW_POLL_MIN_OPTIONS || options.length > FLOW_POLL_MAX_OPTIONS) {
        errors.push(`${where}: send_poll.options must hold ${FLOW_POLL_MIN_OPTIONS}–${FLOW_POLL_MAX_OPTIONS} entries`);
      }
      options.forEach((option, i) => {
        if (typeof option !== 'string' || !option.trim()) {
          errors.push(`${where}: send_poll.options[${i}] must not be empty`);
        } else if (option.length > 100) {
          errors.push(`${where}: send_poll.options[${i}] exceeds 100 chars`);
        }
      });
      break;
    }
    case 'wait_reply': {
      validateVariableName(data.variable, `${where}: wait_reply.variable`, errors);
      if (data.timeoutMinutes !== undefined) {
        const timeout = data.timeoutMinutes;
        if (
          typeof timeout !== 'number' ||
          !Number.isInteger(timeout) ||
          timeout < 1 ||
          timeout > FLOW_MAX_WAIT_MINUTES
        ) {
          errors.push(`${where}: wait_reply.timeoutMinutes must be an integer between 1 and ${FLOW_MAX_WAIT_MINUTES}`);
        }
      }
      break;
    }
    case 'condition': {
      const kind = data.kind;
      if (kind !== 'variable' && kind !== 'keyword' && kind !== 'poll_choice') {
        errors.push(`${where}: condition.kind must be one of variable, keyword, poll_choice`);
        break;
      }
      if (data.operator !== undefined && data.operator !== 'equals' && data.operator !== 'contains') {
        errors.push(`${where}: condition.operator must be equals or contains`);
      }
      if (kind === 'variable') {
        validateVariableName(data.variable, `${where}: condition.variable`, errors);
        if (typeof data.value !== 'string') {
          errors.push(`${where}: condition.value must be a string`);
        }
      } else if (kind === 'keyword') {
        const filterErrors = collectFilterErrors(data.filters);
        filterErrors.forEach(error => errors.push(`${where}: ${error}`));
        const hasFilters =
          isRecord(data.filters) && Array.isArray(data.filters.conditions) && data.filters.conditions.length > 0;
        if (!hasFilters) errors.push(`${where}: condition.filters needs at least one condition`);
      } else if (typeof data.value !== 'string' || !data.value.trim()) {
        errors.push(`${where}: condition.value must not be empty for poll_choice`);
      }
      break;
    }
    case 'delay': {
      const seconds = data.seconds;
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 1 || seconds > FLOW_MAX_DELAY_SECONDS) {
        errors.push(`${where}: delay.seconds must be between 1 and ${FLOW_MAX_DELAY_SECONDS}`);
      }
      break;
    }
    case 'set_variable': {
      validateVariableName(data.variable, `${where}: set_variable.variable`, errors);
      if (typeof data.value !== 'string') {
        errors.push(`${where}: set_variable.value must be a string`);
      }
      break;
    }
    case 'forward': {
      const recipients = Array.isArray(data.recipients) ? data.recipients : [];
      if (recipients.length > FLOW_FORWARD_MAX_RECIPIENTS) {
        errors.push(`${where}: forward.recipients may contain at most ${FLOW_FORWARD_MAX_RECIPIENTS} numbers`);
      }
      recipients.forEach((recipient, i) => {
        if (typeof recipient !== 'string') {
          errors.push(`${where}: forward.recipients[${i}] must be a string`);
          return;
        }
        try {
          normalizePhone(recipient);
        } catch {
          errors.push(`${where}: forward.recipients[${i}] '${recipient}' is not a valid phone number`);
        }
      });
      const hasPool = typeof data.rotatorPoolId === 'string' && data.rotatorPoolId.trim().length > 0;
      if (data.rotatorPoolId !== undefined && !hasPool) {
        errors.push(`${where}: forward.rotatorPoolId must not be empty`);
      }
      if (recipients.length === 0 && !hasPool) {
        errors.push(`${where}: forward needs recipients and/or rotatorPoolId`);
      }
      break;
    }
    case 'ai_reply': {
      if (data.questionVariable !== undefined) {
        validateVariableName(data.questionVariable, `${where}: ai_reply.questionVariable`, errors);
      }
      if (data.outputVariable !== undefined) {
        validateVariableName(data.outputVariable, `${where}: ai_reply.outputVariable`, errors);
      }
      break;
    }
    case 'start_submission': {
      if (typeof data.formId !== 'string' || !data.formId.trim()) {
        errors.push(`${where}: start_submission.formId must not be empty`);
      }
      break;
    }
    case 'end':
      break;
  }
}

/** Normalize one node's data (trim strings, normalize forward phones). Assumes validation passed. */
function normalizeNode(node: FlowNode): FlowNode {
  const data = isRecord(node.data) ? { ...node.data } : {};
  if (node.type === 'send_text' && typeof data.text === 'string') data.text = data.text.trim();
  if (node.type === 'send_poll') {
    if (typeof data.name === 'string') data.name = data.name.trim();
    if (Array.isArray(data.options)) data.options = data.options.map(option => String(option).trim());
  }
  if (node.type === 'forward' && Array.isArray(data.recipients)) {
    const seen = new Set<string>();
    data.recipients = data.recipients
      .map(recipient => normalizePhone(String(recipient)))
      .filter(phone => {
        if (seen.has(phone)) return false;
        seen.add(phone);
        return true;
      });
  }
  if (node.type === 'start' && data.anyMessage === true) {
    // anyMessage wins over filters at runtime; drop the filters so the stored shape says so.
    delete data.filters;
  }
  return { ...node, data };
}

export function validateFlowDefinition(raw: unknown): FlowDefinition {
  const errors: string[] = [];
  if (!isRecord(raw)) throw new Error('definition must be an object with nodes and edges');
  const rawNodes = raw.nodes;
  const rawEdges = raw.edges;
  if (!Array.isArray(rawNodes)) throw new Error('definition.nodes must be an array');
  if (!Array.isArray(rawEdges)) throw new Error('definition.edges must be an array');
  if (rawNodes.length < 1 || rawNodes.length > FLOW_MAX_NODES) {
    errors.push(`definition.nodes must hold 1–${FLOW_MAX_NODES} entries`);
  }
  if (rawEdges.length > FLOW_MAX_EDGES) {
    errors.push(`definition.edges may hold at most ${FLOW_MAX_EDGES} entries`);
  }

  const nodes: FlowNode[] = [];
  const nodeIds = new Set<string>();
  rawNodes.forEach((rawNode, i) => {
    if (!isRecord(rawNode)) {
      errors.push(`nodes[${i}] must be an object`);
      return;
    }
    const id = rawNode.id;
    if (typeof id !== 'string' || !id.trim()) {
      errors.push(`nodes[${i}].id must not be empty`);
      return;
    }
    if (nodeIds.has(id)) {
      errors.push(`node id '${id}' is duplicated`);
      return;
    }
    nodeIds.add(id);
    const type = rawNode.type;
    if (typeof type !== 'string' || !(FLOW_NODE_TYPES as readonly string[]).includes(type)) {
      errors.push(`node '${id}' has unknown type '${String(type)}'`);
      return;
    }
    const position =
      isRecord(rawNode.position) && typeof rawNode.position.x === 'number' && typeof rawNode.position.y === 'number'
        ? { x: rawNode.position.x, y: rawNode.position.y }
        : undefined;
    nodes.push({
      id,
      type: type as FlowNodeType,
      ...(position ? { position } : {}),
      data: isRecord(rawNode.data) ? rawNode.data : {},
    });
  });

  const starts = nodes.filter(node => node.type === 'start');
  if (starts.length !== 1) {
    errors.push(`definition must contain exactly one start node (found ${starts.length})`);
  }

  const edges: FlowEdge[] = [];
  const edgeIds = new Set<string>();
  rawEdges.forEach((rawEdge, i) => {
    if (!isRecord(rawEdge)) {
      errors.push(`edges[${i}] must be an object`);
      return;
    }
    const { id, source, target, sourceHandle } = rawEdge;
    if (typeof id !== 'string' || !id.trim()) {
      errors.push(`edges[${i}].id must not be empty`);
      return;
    }
    if (edgeIds.has(id)) {
      errors.push(`edge id '${id}' is duplicated`);
      return;
    }
    edgeIds.add(id);
    if (typeof source !== 'string' || !nodeIds.has(source)) {
      errors.push(`edge '${id}' source '${String(source)}' is not a node`);
      return;
    }
    if (typeof target !== 'string' || !nodeIds.has(target)) {
      errors.push(`edge '${id}' target '${String(target)}' is not a node`);
      return;
    }
    if (sourceHandle !== undefined && typeof sourceHandle !== 'string') {
      errors.push(`edge '${id}' sourceHandle must be a string`);
      return;
    }
    edges.push({ id, source, target, ...(sourceHandle !== undefined ? { sourceHandle } : {}) });
  });

  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) continue;
    const handle = edge.sourceHandle ?? 'default';
    if (target.type === 'start') errors.push(`edge '${edge.id}' must not point into the start node`);
    if (source.type === 'end') errors.push(`edge '${edge.id}' must not leave an end node`);
    if (source.type === 'condition' && handle !== 'true' && handle !== 'false') {
      errors.push(`edge '${edge.id}' from condition '${source.id}' must use sourceHandle 'true' or 'false'`);
    }
    if (source.type === 'wait_reply' && handle !== 'default' && handle !== 'timeout') {
      errors.push(`edge '${edge.id}' from wait_reply '${source.id}' must use the default or 'timeout' handle`);
    }
    if (source.type !== 'condition' && source.type !== 'wait_reply' && source.type !== 'end' && handle !== 'default') {
      errors.push(`edge '${edge.id}' from '${source.id}' (${source.type}) must use the default handle`);
    }
  }

  // Outgoing-edge arity per node type.
  for (const node of nodes) {
    const outgoing = edges.filter(edge => edge.source === node.id);
    const handles = outgoing.map(edge => edge.sourceHandle ?? 'default');
    const count = (handle: string): number => handles.filter(h => h === handle).length;
    if (node.type === 'start' && count('default') !== 1) {
      errors.push(`start node '${node.id}' needs exactly one outgoing edge`);
    }
    if (node.type === 'condition') {
      if (count('true') !== 1 || count('false') !== 1) {
        errors.push(`condition node '${node.id}' needs exactly one 'true' and one 'false' edge`);
      }
    }
    if (node.type === 'wait_reply') {
      if (count('default') !== 1) {
        errors.push(`wait_reply node '${node.id}' needs exactly one reply (default) edge`);
      }
      if (count('timeout') > 1) {
        errors.push(`wait_reply node '${node.id}' may have at most one 'timeout' edge`);
      }
    }
    if (node.type !== 'condition' && node.type !== 'wait_reply' && node.type !== 'start' && count('default') > 1) {
      errors.push(`node '${node.id}' (${node.type}) may have at most one outgoing edge`);
    }
  }

  // Reachability: every node must be reachable from start.
  if (starts.length === 1) {
    const reachable = new Set<string>([starts[0].id]);
    const queue = [starts[0].id];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const edge of edges) {
        if (edge.source === current && !reachable.has(edge.target)) {
          reachable.add(edge.target);
          queue.push(edge.target);
        }
      }
    }
    const unreachable = nodes.filter(node => !reachable.has(node.id)).map(node => node.id);
    if (unreachable.length > 0) {
      errors.push(`nodes unreachable from start: ${unreachable.join(', ')}`);
    }
  }

  nodes.forEach(node => validateNodeData(node, errors));

  if (errors.length > 0) {
    throw new Error(errors.join('; '));
  }
  return { nodes: nodes.map(normalizeNode), edges };
}
