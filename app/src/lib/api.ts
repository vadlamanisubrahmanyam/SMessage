import { requireSession, useSession } from './session';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`${status} ${code}`);
  }
}

export interface Member {
  id: string;
  displayName: string;
  role: 'admin' | 'member';
  simpleMode: boolean;
  devices: { id: string; identityPubKey: string; platform: 'ios' | 'android' }[];
}

export interface Conversation {
  id: string;
  type: 'direct' | 'group';
  title: string | null;
  memberIds: string[];
}

export interface AuthResult {
  token: string;
  familyId: string;
  memberId: string;
  deviceId: string;
  role: 'admin' | 'member';
}

export interface Envelope {
  id: string;
  conversationId: string;
  senderDeviceId: string;
  senderMemberId: string;
  ciphertext: string;
  createdAt: string;
}

async function request<T>(method: string, path: string, body?: unknown, serverUrl?: string): Promise<T> {
  const session = useSession.getState().session;
  const base = serverUrl ?? session?.serverUrl;
  if (!base) throw new Error('No server configured');
  const res = await fetch(`${base.replace(/\/$/, '')}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(session && !serverUrl ? { Authorization: `Bearer ${session.token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) await useSession.getState().clear();
    throw new ApiError(res.status, (data as { error?: string }).error ?? 'request_failed');
  }
  return data as T;
}

interface DeviceRegistration {
  displayName: string;
  identityPubKey: string;
  platform: 'ios' | 'android';
}

export const api = {
  bootstrap: (serverUrl: string, body: DeviceRegistration & { familyName: string }) =>
    request<AuthResult>('POST', '/v1/bootstrap', body, serverUrl),
  join: (serverUrl: string, body: DeviceRegistration & { code: string }) =>
    request<AuthResult>('POST', '/v1/join', body, serverUrl),
  createInvite: () => request<{ code: string; expiresAt: string }>('POST', '/v1/invites', {}),
  members: () => request<Member[]>('GET', '/v1/members'),
  removeMember: (id: string) => request('DELETE', `/v1/members/${id}`),
  revokeDevice: (id: string) => request('DELETE', `/v1/devices/${id}`),
  setPushToken: (pushToken: string) => request('POST', '/v1/devices/push-token', { pushToken }),
  conversations: () => request<Conversation[]>('GET', '/v1/conversations'),
  createConversation: (body: { type: 'direct' | 'group'; title?: string; memberIds: string[] }) =>
    request<Conversation>('POST', '/v1/conversations', body),
  pendingEnvelopes: (since?: string) =>
    request<Envelope[]>('GET', `/v1/envelopes${since ? `?since=${encodeURIComponent(since)}` : ''}`),
  createBlob: (sizeBytes: number) => request<{ blobId: string; uploadUrl: string }>('POST', '/v1/blobs', { sizeBytes }),
  blobUrl: (id: string) => request<{ downloadUrl: string }>('GET', `/v1/blobs/${id}`),
};

export function socketUrl(): string {
  const { serverUrl } = requireSession();
  return `${serverUrl.replace(/\/$/, '').replace(/^http/, 'ws')}/v1/socket`;
}
