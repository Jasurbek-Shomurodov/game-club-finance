import { relatedClub } from '@/lib/supabase/memberships';
import { canAccessFeature } from '@/lib/permissions';
import type { Club, ClubMembership } from '@/types';

/** A club an agent may ask about, with the member's own access in it. */
export interface AgentClub {
  club: Club;
  role: ClubMembership['role'];
  featureAccess: unknown;
}

/**
 * The clubs a member's agents reach: each active club where the member has the
 * AI assistant feature, with that club's own role and page access. Nothing is
 * carried from one club to another. The consent page, Settings and the MCP
 * server all decide with this.
 */
export function agentClubs(memberships: readonly ClubMembership[]): AgentClub[] {
  return memberships.flatMap((membership) => {
    const club = relatedClub(membership.clubs ?? null);
    if (!club || club.is_active === false || !canAccessFeature(membership.role, membership.feature_access, 'assistant')) return [];
    return [{ club, role: membership.role, featureAccess: membership.feature_access }];
  });
}

/** Who records purchases in a club: the Stock Purchase page's rule and the RPC's (220). */
export const canRecordPurchases = ({ role, featureAccess }: Pick<AgentClub, 'role' | 'featureAccess'>): boolean => (
  (role === 'owner' || role === 'admin') && canAccessFeature(role, featureAccess, 'stock_purchase')
);

/** "Name, address": both clubs have the same name, so the address tells them apart. */
export function agentClubLabel({ name, address }: Pick<Club, 'name' | 'address'>): string {
  return [name, address].filter(Boolean).join(', ');
}
