export type GroupInvitation = { id: string; expiresAt: string };
export type TogetherGroup = { id: string; name: string; role: 'owner' | 'member'; memberCount: number; invitations: GroupInvitation[] };
export type GroupChange =
  | { action: 'create'; groupId: string; name: string }
  | { action: 'invite' | 'leave'; groupId: string }
  | { action: 'revoke'; groupId: string; invitationId: string }
  | { action: 'accept' | 'decline'; token: string };

export type SharedGymSummary = { day: string; sets: number; minutes: number; mine: boolean; sessionId: string | null };

export type GroupDashboard = { groups: TogetherGroup[]; invitationLink?: string };
