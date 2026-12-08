import { WebhookFilters } from '../webhook/filters/filter-types';

/**
 * Flow definition shapes. A definition is the dashboard canvas serialized: nodes carry
 * a free-form `data` bag whose per-type shape is validated on save (flow-validation.ts)
 * and read through the accessors below at runtime. Edges route by `sourceHandle`:
 * condition nodes use 'true'/'false', wait_reply may add 'timeout', everything else
 * uses the single default edge (sourceHandle absent or 'default').
 */

export const FLOW_NODE_TYPES = [
  'start',
  'send_text',
  'send_poll',
  'wait_reply',
  'condition',
  'delay',
  'set_variable',
  'forward',
  'ai_reply',
  'start_submission',
  'end',
] as const;

export type FlowNodeType = (typeof FLOW_NODE_TYPES)[number];

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  position?: { x: number; y: number };
  data?: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
}

export interface FlowDefinition {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/** Hard cap on nodes executed per run segment (one inbound message / one resume). */
export const FLOW_MAX_STEPS_PER_RUN = 50;
export const FLOW_MAX_NODES = 100;
export const FLOW_MAX_EDGES = 200;
export const FLOW_POLL_MIN_OPTIONS = 2;
export const FLOW_POLL_MAX_OPTIONS = 12;
export const FLOW_FORWARD_MAX_RECIPIENTS = 20;
export const FLOW_MAX_DELAY_SECONDS = 43_200; // 12h — inside the 24h state inactivity TTL
export const FLOW_MAX_WAIT_MINUTES = 10_080; // 7 days

export type FlowConditionKind = 'variable' | 'keyword' | 'poll_choice';
export type FlowConditionOperator = 'equals' | 'contains';

export interface StartNodeData {
  anyMessage?: boolean;
  filters?: WebhookFilters;
}

export interface SendTextNodeData {
  text: string;
}

export interface SendPollNodeData {
  name: string;
  options: string[];
  allowMultipleAnswers?: boolean;
}

export interface WaitReplyNodeData {
  variable: string;
  timeoutMinutes?: number;
}

export interface ConditionNodeData {
  kind: FlowConditionKind;
  variable?: string;
  operator?: FlowConditionOperator;
  value?: string;
  filters?: WebhookFilters;
  caseSensitive?: boolean;
}

export interface DelayNodeData {
  seconds: number;
}

export interface SetVariableNodeData {
  variable: string;
  value: string;
}

export interface ForwardNodeData {
  recipients?: string[];
  rotatorPoolId?: string;
}

export interface AiReplyNodeData {
  questionVariable?: string;
  outputVariable?: string;
}

export interface StartSubmissionNodeData {
  formId: string;
}

/** Typed view of a node's data bag (validated on save; runtime reads defensively). */
export function nodeData<T>(node: FlowNode): T {
  return (node.data ?? {}) as T;
}

export function findStartNode(definition: FlowDefinition): FlowNode | undefined {
  return definition.nodes.find(node => node.type === 'start');
}

/** Outgoing edge for a handle ('default' matches an absent sourceHandle). */
export function outgoingEdge(
  definition: FlowDefinition,
  nodeId: string,
  handle: 'default' | 'true' | 'false' | 'timeout',
): FlowEdge | undefined {
  return definition.edges.find(edge => {
    if (edge.source !== nodeId) return false;
    const edgeHandle = edge.sourceHandle ?? 'default';
    return edgeHandle === handle;
  });
}
