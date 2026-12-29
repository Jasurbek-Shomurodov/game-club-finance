import { describe, expect, it } from 'vitest';
import { agentAddressHost, authorizationIdParam, isKnownAgentAddress } from './agentAddress';

describe('isKnownAgentAddress', () => {
  it('knows Claude, ChatGPT and this computer, also with the answer added', () => {
    for (const uri of [
      'https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?code=a&state=b',
      'https://chatgpt.com/connector_platform_oauth_redirect', 'https://chatgpt.com/connector/oauth/abc_1', 'https://chatgpt.com/connector/oauth/abc_1?code=a',
      'http://localhost:3118/callback', 'http://localhost:3118/callback?code=a', 'http://127.0.0.1:5000/cb', 'http://[::1]:5000/cb',
    ]) expect(isKnownAgentAddress(uri), uri).toBe(true);
  });

  it('knows nothing that only looks like them', () => {
    for (const uri of [
      'https://evil.test/api/mcp/auth_callback', 'https://claude.ai.evil.test/api/mcp/auth_callback', 'https://claude.ai@evil.test/api/mcp/auth_callback',
      'https://evil.test/cb?next=https://claude.ai/api/mcp/auth_callback', 'https://evil.test/#https://claude.ai/api/mcp/auth_callback', 'https://claude.ai/other',
      'https://chatgpt.com/other', 'http://claude.ai/api/mcp/auth_callback', 'https://localhost/cb', 'http://localhost.evil.test/cb', 'http://localhost@evil.test/cb',
      'http://user@localhost/cb', 'javascript:alert(1)', 'cursor://callback', '', null, undefined,
    ]) expect(isKnownAgentAddress(uri), String(uri)).toBe(false);
  });
});

describe('what the consent page shows and accepts', () => {
  it('names the host of an address', () => {
    expect(agentAddressHost('https://claude.ai/api/mcp/auth_callback')).toBe('claude.ai');
    expect(agentAddressHost('http://localhost:3118/callback')).toBe('localhost:3118');
    expect(agentAddressHost('nonsense')).toBe('nonsense');
    expect(agentAddressHost(null)).toBe('');
  });

  it('takes only an id as an authorization id, never a path', () => {
    expect(authorizationIdParam('b1f0c2d4-0000-4000-8000-000000000001')).toBe('b1f0c2d4-0000-4000-8000-000000000001');
    expect(authorizationIdParam('abcDEF_123')).toBe('abcDEF_123');
    for (const value of ['../../user', 'a/b', 'a?b=c', 'a%2Fb', '', null, undefined, 'x'.repeat(129)]) expect(authorizationIdParam(value)).toBeNull();
  });
});
