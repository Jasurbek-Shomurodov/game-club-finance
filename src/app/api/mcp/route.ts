import { createMcpEndpoint } from '@/lib/mcp/server';

export const runtime = 'nodejs';
export const maxDuration = 60;

// One per server instance, so the limits count every agent this instance serves.
const endpoint = createMcpEndpoint();

/** The read-only MCP server for outside AI agents (docs/modules/mcp.md). */
export const GET = endpoint.handle;
export const POST = endpoint.handle;
export const DELETE = endpoint.handle;
