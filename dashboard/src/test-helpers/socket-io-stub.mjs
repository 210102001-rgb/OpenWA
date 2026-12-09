// In-memory socket.io-client stand-in for hook tests (see socket-stub-hooks.mjs, which redirects
// the 'socket.io-client' specifier here). Every io() call records a FakeSocket in `sockets` so a
// test can drive connect/disconnect/message events deterministically and inspect which handlers
// each socket instance received.
export class FakeSocket {
  constructor() {
    this.connected = false;
    this.disconnected = false;
    this.handlers = new Map();
    this.io = {
      on: () => undefined,
    };
  }

  on(event, handler) {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
    return this;
  }

  off(event, handler) {
    const list = this.handlers.get(event) ?? [];
    this.handlers.set(
      event,
      list.filter(entry => entry !== handler),
    );
    return this;
  }

  emit() {
    return true;
  }

  disconnect() {
    this.connected = false;
    this.disconnected = true;
    return this;
  }

  fire(event, ...args) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  handlerCount(event) {
    return (this.handlers.get(event) ?? []).length;
  }
}

export const sockets = [];

export function io() {
  const socket = new FakeSocket();
  sockets.push(socket);
  return socket;
}
