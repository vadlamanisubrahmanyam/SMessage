import { router, Stack } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { conversationTitle, useFamily } from '@/lib/family';
import { lastMessages, type MessageRow } from '@/lib/localDb';
import { messenger } from '@/lib/messaging';
import { useSession } from '@/lib/session';
import { colors, touch } from '@/theme';

function preview(m: MessageRow | undefined, mine: boolean): string {
  if (!m) return 'No messages yet';
  const who = mine ? 'You: ' : '';
  if (m.type === 'voice') return `${who}Voice message`;
  if (m.type === 'video') return `${who}Video message`;
  return `${who}${m.body ?? ''}`;
}

function timeLabel(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString();
}

export default function Chats() {
  const db = useSQLiteContext();
  const session = useSession((s) => s.session)!;
  const { conversations, refresh } = useFamily();
  const [last, setLast] = useState<Record<string, MessageRow>>({});
  const [refreshing, setRefreshing] = useState(false);

  const loadLast = useCallback(async () => {
    const rows = await lastMessages(db);
    setLast(Object.fromEntries(rows.map((r) => [r.conversation_id, r])));
  }, [db]);

  useEffect(() => {
    let alive = true;
    const reload = () =>
      lastMessages(db).then((rows) => {
        if (alive) setLast(Object.fromEntries(rows.map((r) => [r.conversation_id, r])));
      });
    void reload();
    void refresh().catch(() => undefined);
    const unsubscribe = messenger.subscribe(() => void reload());
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [db, refresh]);

  const sorted = [...conversations].sort((a, b) =>
    (last[b.id]?.sent_at ?? '').localeCompare(last[a.id]?.sent_at ?? ''),
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/family')} style={styles.headerBtn} accessibilityRole="button">
              <Text style={styles.headerBtnText}>Family</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={sorted}
        keyExtractor={(c) => c.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await refresh().catch(() => undefined);
              await loadLast();
              setRefreshing(false);
            }}
          />
        }
        ListEmptyComponent={<Text style={styles.empty}>Your chats will appear here.</Text>}
        renderItem={({ item }) => {
          const title = conversationTitle(item, session.memberId);
          const m = last[item.id];
          return (
            <Pressable style={styles.row} onPress={() => router.push(`/chat/${item.id}`)} accessibilityRole="button">
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{title.slice(0, 2).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <View style={styles.rowTop}>
                  <Text style={styles.name} numberOfLines={1}>
                    {title}
                  </Text>
                  <Text style={styles.time}>{timeLabel(m?.sent_at)}</Text>
                </View>
                <Text style={styles.preview} numberOfLines={1}>
                  {preview(m, m?.sender_member_id === session.memberId)}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  headerBtn: { minHeight: touch, justifyContent: 'center', paddingHorizontal: 8 },
  headerBtnText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#EEF0F2' },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '600', fontSize: 17, color: '#3F4650' },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  name: { fontSize: 16, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  time: { fontSize: 12, color: colors.muted },
  preview: { fontSize: 14, color: colors.muted },
  empty: { textAlign: 'center', color: colors.muted, marginTop: 48, fontSize: 15 },
});
