import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

export interface Session {
  serverUrl: string;
  token: string;
  familyId: string;
  memberId: string;
  deviceId: string;
  role: 'admin' | 'member';
}

const SESSION_KEY = 'kinchat.session';

export const defaultServerUrl: string =
  (Constants.expoConfig?.extra?.defaultServerUrl as string | undefined) ?? 'http://192.168.1.10:3000';

interface SessionState {
  loaded: boolean;
  session: Session | null;
  load: () => Promise<void>;
  save: (session: Session) => Promise<void>;
  clear: () => Promise<void>;
}

export const useSession = create<SessionState>((set) => ({
  loaded: false,
  session: null,
  load: async () => {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    set({ loaded: true, session: raw ? (JSON.parse(raw) as Session) : null });
  },
  save: async (session) => {
    await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
    set({ session });
  },
  clear: async () => {
    await SecureStore.deleteItemAsync(SESSION_KEY);
    set({ session: null });
  },
}));

export function requireSession(): Session {
  const s = useSession.getState().session;
  if (!s) throw new Error('Not signed in');
  return s;
}
