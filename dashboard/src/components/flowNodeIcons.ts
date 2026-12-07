import {
  Bot,
  ClipboardCheck,
  Clock,
  Flag,
  Forward,
  GitBranch,
  ListChecks,
  MessageSquare,
  Play,
  Timer,
  Variable,
  type LucideIcon,
} from 'lucide-react';
import type { FlowNodeType } from '../services/api';

/** Canvas + palette icon per flow node type. */
export const FLOW_NODE_ICONS: Record<FlowNodeType, LucideIcon> = {
  start: Play,
  send_text: MessageSquare,
  send_poll: ListChecks,
  wait_reply: Clock,
  condition: GitBranch,
  delay: Timer,
  set_variable: Variable,
  forward: Forward,
  ai_reply: Bot,
  start_submission: ClipboardCheck,
  end: Flag,
};
