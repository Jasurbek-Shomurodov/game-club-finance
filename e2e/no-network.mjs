// Loaded into the test server before anything else (NODE_OPTIONS in playwright.config.mjs): it may open connections to
// this machine only, so no test can reach Telegram or any other real service, whatever the environment holds.
import net from 'node:net';

const local = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::']);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connectLocally(...args) {
  // Node passes its own normalized [options, callback] array, or the arguments as they were given.
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof first === 'object' && first !== null ? (first.path ? 'localhost' : first.host ?? 'localhost') : typeof second === 'string' ? second : 'localhost';
  if (local.has(host)) return connect.apply(this, args);
  console.error(`[e2e] blocked a connection to ${host}`);
  process.nextTick(() => this.destroy(new Error(`The browser tests may not connect to ${host}.`)));
  return this;
};
