// ESM customization hook: redirects the bare 'socket.io-client' specifier to the in-memory
// fake in socket-io-stub.mjs. Registered by useWebSocket.test.ts (via node:module register)
// before it dynamically imports the hook, alongside the Vite-shim hooks from register-hooks.ts.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'socket.io-client') {
    return { url: new URL('./socket-io-stub.mjs', import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
