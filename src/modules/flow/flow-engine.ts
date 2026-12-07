import { renderTemplate } from '../../common/utils/template-render';
import { evaluateFilters, LidResolver } from '../webhook/filters/filter-evaluator';
import {
  AiReplyNodeData,
  ConditionNodeData,
  DelayNodeData,
  FLOW_MAX_STEPS_PER_RUN,
  FlowDefinition,
  FlowNode,
  ForwardNodeData,
  SendPollNodeData,
  SendTextNodeData,
  SetVariableNodeData,
  StartSubmissionNodeData,
  WaitReplyNodeData,
  nodeData,
  outgoingEdge,
} from './flow-types';

/**
 * The flow execution engine: walks a validated definition from a node until the run
 * completes, parks (wait_reply / delay), hands off to a submission, or trips the step
 * guard. All side effects go through FlowPort, so the same engine drives the live
 * runtime (real WhatsApp sends) and the dry-run simulation (recording port, no sends).
 * One engine call is one run segment — at most FLOW_MAX_STEPS_PER_RUN nodes execute, so
 * a graph loop can never spin a chat forever.
 */

export interface FlowRunState {
  variables: Record<string, string>;
  /** Body of the last inbound message this run consumed. */
  lastMessage: string;
  /** Raw-ish record of that message for keyword conditions (body/sender/isGroup/type). */
  message: Record<string, unknown>;
  lastPollChoice: string | null;
  senderName: string;
  senderPhone: string;
  chatId: string;
}

export interface FlowPort {
  sendText(text: string): Promise<boolean>;
  sendPoll(name: string, options: string[], allowMultipleAnswers: boolean): Promise<boolean>;
  forward(data: ForwardNodeData, summary: string): Promise<void>;
  aiReply(question: string, variables: Record<string, string>): Promise<string>;
  startSubmission(formId: string): Promise<boolean>;
}

export interface FlowStepLog {
  nodeId: string;
  type: string;
  action: string;
  detail: string;
}

export type FlowRunOutcome =
  | { status: 'completed'; steps: FlowStepLog[]; variables: Record<string, string> }
  | {
      status: 'waiting';
      steps: FlowStepLog[];
      variables: Record<string, string>;
      waitNodeId: string;
      timeoutMinutes: number | null;
    }
  | {
      status: 'delayed';
      steps: FlowStepLog[];
      variables: Record<string, string>;
      resumeNodeId: string;
      delaySeconds: number;
    }
  | { status: 'submission'; steps: FlowStepLog[]; variables: Record<string, string> }
  | {
      status: 'send_failed';
      steps: FlowStepLog[];
      variables: Record<string, string>;
      nodeId: string;
    }
  | { status: 'loop_guard'; steps: FlowStepLog[]; variables: Record<string, string>; nodeId: string };

function render(text: string, state: FlowRunState): string {
  // Built-ins win over flow variables (validation already reserves both names).
  return renderTemplate(text, { ...state.variables, name: state.senderName, sender: state.senderPhone });
}

function compare(actual: string, operator: string, expected: string, caseSensitive: boolean): boolean {
  const left = caseSensitive ? actual : actual.toLowerCase();
  const right = caseSensitive ? expected : expected.toLowerCase();
  return operator === 'contains' ? left.includes(right) : left === right;
}

function evaluateCondition(node: FlowNode, state: FlowRunState, resolveLid?: LidResolver): boolean {
  const data = nodeData<ConditionNodeData>(node);
  const operator = data.operator ?? 'equals';
  const caseSensitive = data.caseSensitive === true;
  switch (data.kind) {
    case 'variable':
      return compare(state.variables[data.variable ?? ''] ?? '', operator, data.value ?? '', caseSensitive);
    case 'poll_choice':
      return compare(
        state.lastPollChoice ?? state.variables.pollChoice ?? '',
        operator,
        data.value ?? '',
        caseSensitive,
      );
    case 'keyword':
      return evaluateFilters(data.filters, 'message.received', state.message, resolveLid);
    default:
      return false;
  }
}

export async function runFlow(
  definition: FlowDefinition,
  startNodeId: string,
  state: FlowRunState,
  port: FlowPort,
  options: { maxSteps?: number; resolveLid?: LidResolver } = {},
): Promise<FlowRunOutcome> {
  const maxSteps = options.maxSteps ?? FLOW_MAX_STEPS_PER_RUN;
  const byId = new Map(definition.nodes.map(node => [node.id, node]));
  const steps: FlowStepLog[] = [];
  const variables = { ...state.variables };
  const runState: FlowRunState = { ...state, variables };
  let currentId: string | undefined = startNodeId;
  let executed = 0;

  const next = (nodeId: string, handle: 'default' | 'true' | 'false' | 'timeout' = 'default'): string | undefined =>
    outgoingEdge(definition, nodeId, handle)?.target;

  while (currentId) {
    const node = byId.get(currentId);
    if (!node) {
      steps.push({ nodeId: currentId, type: 'unknown', action: 'missing_node', detail: 'Node no longer exists' });
      return { status: 'completed', steps, variables };
    }
    executed++;
    if (executed > maxSteps) {
      steps.push({
        nodeId: node.id,
        type: node.type,
        action: 'loop_guard',
        detail: `Step limit ${maxSteps} reached; run stopped`,
      });
      return { status: 'loop_guard', steps, variables, nodeId: node.id };
    }

    switch (node.type) {
      case 'start': {
        steps.push({ nodeId: node.id, type: node.type, action: 'trigger', detail: 'Flow started' });
        currentId = next(node.id);
        break;
      }
      case 'send_text': {
        const text = render(nodeData<SendTextNodeData>(node).text ?? '', runState);
        const sent = await port.sendText(text);
        steps.push({ nodeId: node.id, type: node.type, action: sent ? 'send_text' : 'send_failed', detail: text });
        if (!sent) return { status: 'send_failed', steps, variables, nodeId: node.id };
        currentId = next(node.id);
        break;
      }
      case 'send_poll': {
        const data = nodeData<SendPollNodeData>(node);
        const name = render(data.name ?? '', runState);
        const pollOptions = (data.options ?? []).map(option => render(option, runState));
        const sent = await port.sendPoll(name, pollOptions, data.allowMultipleAnswers === true);
        steps.push({
          nodeId: node.id,
          type: node.type,
          action: sent ? 'send_poll' : 'send_failed',
          detail: `${name} [${pollOptions.join(' | ')}]`,
        });
        if (!sent) return { status: 'send_failed', steps, variables, nodeId: node.id };
        currentId = next(node.id);
        break;
      }
      case 'wait_reply': {
        const data = nodeData<WaitReplyNodeData>(node);
        steps.push({
          nodeId: node.id,
          type: node.type,
          action: 'wait_reply',
          detail: `Waiting for reply into {${data.variable}}${data.timeoutMinutes ? ` (timeout ${data.timeoutMinutes}m)` : ''}`,
        });
        return {
          status: 'waiting',
          steps,
          variables,
          waitNodeId: node.id,
          timeoutMinutes: data.timeoutMinutes ?? null,
        };
      }
      case 'condition': {
        const result = evaluateCondition(node, runState, options.resolveLid);
        const data = nodeData<ConditionNodeData>(node);
        steps.push({
          nodeId: node.id,
          type: node.type,
          action: 'condition',
          detail: `${data.kind} → ${result ? 'true' : 'false'}`,
        });
        currentId = next(node.id, result ? 'true' : 'false');
        break;
      }
      case 'delay': {
        const seconds = nodeData<DelayNodeData>(node).seconds;
        const resumeNodeId = next(node.id);
        steps.push({ nodeId: node.id, type: node.type, action: 'delay', detail: `Delay ${seconds}s` });
        if (!resumeNodeId) return { status: 'completed', steps, variables };
        return { status: 'delayed', steps, variables, resumeNodeId, delaySeconds: seconds };
      }
      case 'set_variable': {
        const data = nodeData<SetVariableNodeData>(node);
        const value = render(data.value ?? '', runState);
        variables[data.variable] = value;
        steps.push({
          nodeId: node.id,
          type: node.type,
          action: 'set_variable',
          detail: `{${data.variable}} = ${value}`,
        });
        currentId = next(node.id);
        break;
      }
      case 'forward': {
        const data = nodeData<ForwardNodeData>(node);
        const summary = `Pesan dari ${runState.senderName} (${runState.senderPhone}):\n\n${runState.lastMessage || '(pesan media)'}`;
        await port.forward(data, summary);
        const targets = [...(data.recipients ?? []), ...(data.rotatorPoolId ? [`rotator:${data.rotatorPoolId}`] : [])];
        steps.push({
          nodeId: node.id,
          type: node.type,
          action: 'forward',
          detail: `Forwarded to ${targets.join(', ')}`,
        });
        currentId = next(node.id);
        break;
      }
      case 'ai_reply': {
        const data = nodeData<AiReplyNodeData>(node);
        const question = data.questionVariable ? (variables[data.questionVariable] ?? '') : runState.lastMessage;
        const answer = await port.aiReply(question, { ...variables });
        if (data.outputVariable) variables[data.outputVariable] = answer;
        steps.push({ nodeId: node.id, type: node.type, action: 'ai_reply', detail: answer });
        if (answer) {
          const sent = await port.sendText(answer);
          if (!sent) return { status: 'send_failed', steps, variables, nodeId: node.id };
        }
        currentId = next(node.id);
        break;
      }
      case 'start_submission': {
        const data = nodeData<StartSubmissionNodeData>(node);
        const started = await port.startSubmission(data.formId);
        steps.push({
          nodeId: node.id,
          type: node.type,
          action: started ? 'start_submission' : 'submission_unavailable',
          detail: `Form ${data.formId}`,
        });
        // A started submission owns the conversation state now; the flow ends either way.
        return started ? { status: 'submission', steps, variables } : { status: 'completed', steps, variables };
      }
      case 'end': {
        steps.push({ nodeId: node.id, type: node.type, action: 'end', detail: 'Flow ended' });
        return { status: 'completed', steps, variables };
      }
    }
  }
  return { status: 'completed', steps, variables };
}

/** Extract a poll choice from an inbound payload when the engine surfaced one. */
export function extractPollChoice(message: Record<string, unknown>): string | null {
  const vote = message.pollVote;
  if (vote && typeof vote === 'object') {
    const record = vote as Record<string, unknown>;
    const selected = record.selectedOptions;
    if (Array.isArray(selected) && typeof selected[0] === 'string') return selected[0];
    if (typeof record.option === 'string') return record.option;
    if (typeof record.selectedOption === 'string') return record.selectedOption;
  }
  const selected = message.selectedOptions;
  if (Array.isArray(selected) && typeof selected[0] === 'string') return selected[0];
  return null;
}

/** Minimal message record for keyword conditions, rebuilt from run state. */
export function stateMessageRecord(state: {
  chatId: string;
  senderPhone: string;
  lastMessage: string;
}): Record<string, unknown> {
  return {
    body: state.lastMessage,
    from: `${state.senderPhone}@c.us`,
    author: state.chatId.endsWith('@g.us') ? `${state.senderPhone}@c.us` : undefined,
    chatId: state.chatId,
    isGroup: state.chatId.endsWith('@g.us'),
    type: 'text',
    fromMe: false,
  };
}
