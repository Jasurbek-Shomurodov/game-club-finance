/**
 * Where an agent's sign-in may send its answer. Anyone can register an agent
 * under any name, so an approval only ever goes to Claude, ChatGPT or an app on
 * the person's own computer (Claude Code). Free of server imports: the consent
 * page uses it in the browser.
 */
const WEB_CALLBACKS = [
  /^https:\/\/claude\.(?:ai|com)\/api\/mcp\/auth_callback$/,
  /^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/,
  /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/,
];
const OWN_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

/** Also takes the full way back to the agent, with the code or error added to the address. */
export function isKnownAgentAddress(uri: string | null | undefined): boolean {
  try {
    const url = new URL(uri ?? '');
    if (WEB_CALLBACKS.some((pattern) => pattern.test(String(uri).split(/[?#]/)[0]))) return true;
    return url.protocol === 'http:' && OWN_COMPUTER.includes(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Where the browser goes after the decision, shown so a stranger's request stands out. */
export function agentAddressHost(uri: string | null | undefined): string {
  try {
    const url = new URL(uri ?? '');
    return url.host || url.protocol;
  } catch {
    return uri ?? '';
  }
}

/** The id Supabase's OAuth server gives a request; it becomes part of a request path, so nothing else is accepted. */
export function authorizationIdParam(value: string | null | undefined): string | null {
  return value && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
}
