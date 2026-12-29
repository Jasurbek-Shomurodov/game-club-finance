import { protectedResourceMetadata } from '@/lib/mcp/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `/.well-known/oauth-protected-resource` (rewritten here by next.config.mjs): where an agent signs in for /api/mcp. */
export const GET = protectedResourceMetadata;
