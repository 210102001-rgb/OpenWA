// src/modules/events/dto/ws-messages.dto.ts

/**
 * WebSocket message types for subscription protocol
 */

// Client -> Server message types
export type WSClientMessageType = 'subscribe' | 'unsubscribe' | 'ping';

// Server -> Client message types
export type WSServerMessageType = 'subscribed' | 'unsubscribed' | 'event' | 'error' | 'pong';

// Valid event types that can be subscribed to over the socket. Every entry here MUST have a
// matching EventsGateway.emit* producer — the drift guard in events.gateway.spec asserts this.
export const SUBSCRIBABLE_EVENTS = [
  'message.received',
  'message.sent',
  'message.persisted',
  'message.ack',
  'message.revoked',
  'message.reaction',
  'message.edited',
  'session.status',
  'session.qr',
  'session.authenticated',
  'session.disconnected',
  'session.restriction',
  'group.join',
  'group.leave',
  'group.update',
  'call.received',
  'status.received',
  'presence.update',
  'call.accepted',
  'call.rejected',
  'call.missed',
] as const;

export type SubscribableEvent = (typeof SUBSCRIBABLE_EVENTS)[number] | '*';

// Client -> Server: Subscribe request
export interface WSSubscribeRequest {
  /** Message discriminator. */
  type: 'subscribe';
  /** Session to subscribe to, or '*' for every session the key may access. */
  sessionId: string;
  /** Event types to receive (see SUBSCRIBABLE_EVENTS), or ['*'] for all. */
  events: string[];
  /** Client-chosen correlation id echoed on the confirmation/error. */
  requestId?: string;
}

// Client -> Server: Unsubscribe request
export interface WSUnsubscribeRequest {
  /** Message discriminator. */
  type: 'unsubscribe';
  /** Session to unsubscribe from ('*' removes the all-sessions subscription). */
  sessionId: string;
  /** Client-chosen correlation id echoed on the confirmation/error. */
  requestId?: string;
}

// Client -> Server: Ping
export interface WSPingRequest {
  /** Message discriminator. */
  type: 'ping';
  /** Client-chosen correlation id echoed on the pong. */
  requestId?: string;
}

// Union type for all client messages
export type WSClientMessage = WSSubscribeRequest | WSUnsubscribeRequest | WSPingRequest;

// Server -> Client: Subscription confirmed
export interface WSSubscribedResponse {
  /** Message discriminator. */
  type: 'subscribed';
  /** Session the subscription was registered for. */
  sessionId: string;
  /** Event types now subscribed. */
  events: string[];
  /** Correlation id from the subscribe request, when one was sent. */
  requestId?: string;
  /** Server timestamp (ISO 8601). */
  timestamp: string;
}

// Server -> Client: Unsubscription confirmed
export interface WSUnsubscribedResponse {
  /** Message discriminator. */
  type: 'unsubscribed';
  /** Session the subscription was removed for. */
  sessionId: string;
  /** Correlation id from the unsubscribe request, when one was sent. */
  requestId?: string;
  /** Server timestamp (ISO 8601). */
  timestamp: string;
}

// Server -> Client: Event payload
export interface WSEventMessage {
  /** Message discriminator. */
  type: 'event';
  payload: {
    /** Event type (one of SUBSCRIBABLE_EVENTS). */
    event: string;
    /** Session the event belongs to. */
    sessionId: string;
    /** Event-specific data (shape depends on the event type). */
    data: unknown;
  };
  /** Server timestamp (ISO 8601). */
  timestamp: string;
}

// Server -> Client: Error
export interface WSErrorResponse {
  /** Message discriminator. */
  type: 'error';
  /** Machine-readable error code. */
  code: string;
  /** Human-readable error message. */
  message: string;
  /** Correlation id from the offending request, when one was sent. */
  requestId?: string;
  /** Server timestamp (ISO 8601). */
  timestamp: string;
}

// Server -> Client: Pong
export interface WSPongResponse {
  /** Message discriminator. */
  type: 'pong';
  /** Correlation id from the ping, when one was sent. */
  requestId?: string;
  /** Server timestamp (ISO 8601). */
  timestamp: string;
}

// Union type for all server messages
export type WSServerMessage =
  WSSubscribedResponse | WSUnsubscribedResponse | WSEventMessage | WSErrorResponse | WSPongResponse;

// Room name builder
export function buildRoomName(sessionId: string, event: string): string {
  return `session:${sessionId}:${event}`;
}

// Parse room name back to components
export function parseRoomName(room: string): { sessionId: string; event: string } | null {
  const match = room.match(/^session:([^:]+):(.+)$/);
  if (!match) return null;
  return { sessionId: match[1], event: match[2] };
}
