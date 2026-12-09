// Types for socket-io-stub.mjs (the runtime fake is plain JS so the loader hook can serve it
// without transpilation; this declaration keeps `tsc -p tsconfig.test.json` honest about it).
export declare class FakeSocket {
  connected: boolean;
  disconnected: boolean;
  handlers: Map<string, Array<(...args: unknown[]) => void>>;
  io: { on: (event: string, handler: (...args: unknown[]) => void) => undefined };
  on(event: string, handler: (...args: unknown[]) => void): this;
  off(event: string, handler: (...args: unknown[]) => void): this;
  emit(): boolean;
  disconnect(): this;
  fire(event: string, ...args: unknown[]): void;
  handlerCount(event: string): number;
}

export declare const sockets: FakeSocket[];
export declare function io(): FakeSocket;
