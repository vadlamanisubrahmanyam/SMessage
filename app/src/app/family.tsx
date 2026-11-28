import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { getOrCreateIdentity, resetIdentity, safetyNumber } from '@/lib/crypto';
import { useFamily } from '@/lib/family';
import { messenger } from '@/lib/messaging';
import { useSession } from '@/lib/session';
import { colors, touch } from '@/theme';

export default function Family() {
  const db = useSQLiteContext();
  const session = useSession((s) => s.session)!;
  const clear = useSession((s) => s.clear);
  const { members, refresh } = useFamily();
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [mySafety, setMySafety] = useState('');
  const isAdmin = session.role === 'admin';

  useEffect(() => {
    void refresh().catch(() => undefined);
    void getOrCreateIdentity().then((k) => setMySafety(safetyNumber(k.publicKey)));
  }, [refresh]);

  async function createInvite() {
    try {
      setInvite(await api.createInvite());
    } catch {
      Alert.alert('Could not create invite', 'Check your connection and try again.');
    }
  }

  async function openChat(memberId: string) {
    const conv = await api.createConversation({ type: 'direct', memberIds: [memberId] });
    await refresh();
    router.push(`/chat/${conv.id}`);
  }

  function manage(memberId: string, name: string) {
    if (!isAdmin || memberId === session.memberId) return;
    Alert.alert(name, 'Remove this person and sign out all their phones?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await api.removeMember(memberId);
          await refresh();
        },
      },
    ]);
  }

  function signOut() {
    Alert.alert('Sign out?', 'Messages on this phone will be deleted. You will need a new invite code to rejoin.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          messenger.stop();
          await db.execAsync('DELETE FROM message; DELETE FROM kv;');
          await resetIdentity();
          await clear();
          router.replace('/join');
        },
      },
    ]);
  }

  const list = Object.values(members);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: 20, gap: 18 }}>
      {isAdmin && (
        <View style={styles.card}>
          <Text style={styles.label}>INVITE A FAMILY MEMBER</Text>
          {invite ? (
            <>
              <Text style={styles.code}>{invite.code.replace(/(\d{3})(\d{3})/, '$1 $2')}</Text>
              <Text style={styles.muted}>Single use · expires {new Date(invite.expiresAt).toLocaleString()}</Text>
              <Pressable
                style={styles.primary}
                accessibilityRole="button"
                onPress={() =>
                  Share.share({
                    message: `Join our family on KinChat. Server: ${session.serverUrl}  Invite code: ${invite.code}`,
                  })
                }
              >
                <Text style={styles.primaryText}>Share invite</Text>
              </Pressable>
            </>
          ) : (
            <Pressable style={styles.primary} onPress={createInvite} accessibilityRole="button">
              <Text style={styles.primaryText}>Create invite code</Text>
            </Pressable>
          )}
        </View>
      )}

      <Text style={styles.label}>MEMBERS · {list.length}</Text>
      <View style={styles.card}>
        {list.map((m) => (
          <Pressable
            key={m.id}
            style={styles.member}
            onPress={() => (m.id === session.memberId ? undefined : void openChat(m.id))}
            onLongPress={() => manage(m.id, m.displayName)}
            accessibilityRole="button"
            accessibilityHint={m.id === session.memberId ? undefined : 'Opens a private chat'}
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{m.displayName.slice(0, 1).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>
                {m.displayName}
                {m.id === session.memberId ? ' (you)' : ''}
              </Text>
              <Text style={styles.muted}>
                {m.devices.length} {m.devices.length === 1 ? 'phone' : 'phones'}
              </Text>
            </View>
            <Text style={styles.badge}>{m.role === 'admin' ? 'Admin' : 'Member'}</Text>
          </Pressable>
        ))}
      </View>
      {isAdmin && <Text style={styles.muted}>Long-press a member to remove them.</Text>}

      <View style={styles.card}>
        <Text style={styles.label}>YOUR SAFETY NUMBER</Text>
        <Text style={styles.safety}>{mySafety}</Text>
        <Text style={styles.muted}>Compare this with a relative in person to confirm nobody is listening in.</Text>
      </View>

      <Pressable onPress={signOut} style={styles.danger} accessibilityRole="button">
        <Text style={{ color: colors.danger, fontWeight: '600', fontSize: 15 }}>Sign out of this phone</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F7F8' },
  card: { backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 10 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  code: { fontSize: 30, fontWeight: '700', letterSpacing: 2, color: colors.ink },
  muted: { fontSize: 13, color: colors.muted },
  primary: { height: touch + 4, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  member: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '600', color: '#3F4650' },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  badge: { fontSize: 12, fontWeight: '600', color: '#3F4650', backgroundColor: '#EEF0F2', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  safety: { fontSize: 20, fontWeight: '600', letterSpacing: 1, color: colors.ink, fontVariant: ['tabular-nums'] },
  danger: { minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
});
