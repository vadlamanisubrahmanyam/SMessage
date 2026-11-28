import { create } from 'zustand';
import { api, type Conversation, type Member } from './api';

interface FamilyState {
  members: Record<string, Member>;
  conversations: Conversation[];
  typing: Record<string, string | undefined>; // conversationId -> memberId currently typing
  refresh: () => Promise<void>;
  setTyping: (conversationId: string, memberId: string) => void;
}

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

export const useFamily = create<FamilyState>((set) => ({
  members: {},
  conversations: [],
  typing: {},
  refresh: async () => {
    const [members, conversations] = await Promise.all([api.members(), api.conversations()]);
    set({ members: Object.fromEntries(members.map((m) => [m.id, m])), conversations });
  },
  setTyping: (conversationId, memberId) => {
    set((s) => ({ typing: { ...s.typing, [conversationId]: memberId } }));
    // Clear the indicator 4 s after the last keystroke event.
    clearTimeout(typingTimers.get(conversationId));
    typingTimers.set(
      conversationId,
      setTimeout(() => set((s) => ({ typing: { ...s.typing, [conversationId]: undefined } })), 4000),
    );
  },
}));

export function devicePublicKey(deviceId: string): string | undefined {
  for (const m of Object.values(useFamily.getState().members)) {
    const d = m.devices.find((x) => x.id === deviceId);
    if (d) return d.identityPubKey;
  }
  return undefined;
}

export function conversationTitle(c: Conversation, myMemberId: string): string {
  if (c.title) return c.title;
  const members = useFamily.getState().members;
  const others = c.memberIds.filter((id) => id !== myMemberId).map((id) => members[id]?.displayName ?? 'Someone');
  return others.join(', ') || 'Just you';
}
