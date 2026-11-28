import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoNote, VoiceNote } from '@/components/MediaPlayers';
import { VoiceRecordButton } from '@/components/VoiceRecordButton';
import { conversationTitle, useFamily } from '@/lib/family';
import { listMessages, rowToPayload, type MessageRow } from '@/lib/localDb';
import { uploadEncrypted } from '@/lib/media';
import { messenger } from '@/lib/messaging';
import { useSession } from '@/lib/session';
import { colors, touch } from '@/theme';

const statusMark: Record<MessageRow['status'], string> = {
  queued: '🕓',
  sent: '✓',
  received: '',
  failed: '!',
};

export default function ChatThread() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const session = useSession((s) => s.session)!;
  const { conversations, members, typing } = useFamily();
  const conversation = conversations.find((c) => c.id === id);
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [text, setText] = useState('');
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    let alive = true;
    const reload = () =>
      listMessages(db, id).then((r) => {
        if (alive) setRows(r);
      });
    void reload();
    const unsubscribe = messenger.subscribe((cid) => {
      if (cid === id || cid === '*') void reload();
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [db, id]);

  const typingMember = typing[id];
  const typingName = typingMember ? members[typingMember]?.displayName : undefined;

  async function sendText() {
    const body = text.trim();
    if (!body) return;
    setText('');
    await messenger.send(id, { type: 'text', body });
  }

  async function sendVoice(uri: string, durationMs: number) {
    setUploading(true);
    try {
      const media = await uploadEncrypted(uri, 'audio/mp4', durationMs);
      await messenger.send(id, { type: 'voice', media });
    } catch {
      Alert.alert('Not sent', 'The voice message could not be uploaded. Check your connection and try again.');
    } finally {
      setUploading(false);
    }
  }

  const title = conversation ? conversationTitle(conversation, session.memberId) : 'Chat';

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <Stack.Screen
        options={{
          title,
          headerTitle: () => (
            <View>
              <Text style={styles.headerTitle}>{title}</Text>
              <Text style={styles.headerSub}>{typingName ? `${typingName} is typing…` : 'End-to-end encrypted'}</Text>
            </View>
          ),
        }}
      />
      <FlatList
        inverted
        data={rows}
        keyExtractor={(r) => r.id}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        renderItem={({ item }) => {
          const mine = item.sender_member_id === session.memberId;
          const payload = rowToPayload(item);
          const isGroup = conversation?.type === 'group';
          return (
            <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%', gap: 4 }}>
              {!mine && isGroup && (
                <Text style={styles.sender}>{members[item.sender_member_id]?.displayName ?? 'Someone'}</Text>
              )}
              {payload.type === 'video' && payload.media ? (
                <VideoNote media={payload.media} />
              ) : (
                <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                  {payload.type === 'voice' && payload.media ? (
                    <VoiceNote media={payload.media} mine={mine} />
                  ) : (
                    <Text style={[styles.body, mine && { color: '#fff' }]}>{payload.body}</Text>
                  )}
                </View>
              )}
              <Text style={[styles.meta, { alignSelf: mine ? 'flex-end' : 'flex-start' }]}>
                {new Date(item.sent_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{' '}
                {mine ? statusMark[item.status] : ''}
              </Text>
            </View>
          );
        }}
      />
      {uploading && <Text style={styles.uploading}>Encrypting and sending…</Text>}
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={(t) => {
            setText(t);
            messenger.sendTyping(id);
          }}
          placeholder="Message"
          multiline
          accessibilityLabel="Message"
        />
        <Pressable
          onPress={() => router.push({ pathname: '/record-video', params: { conversationId: id } })}
          style={styles.iconBtn}
          accessibilityRole="button"
          accessibilityLabel="Record a video message"
        >
          <Text style={{ fontSize: 22 }}>🎥</Text>
        </Pressable>
        {text.trim() ? (
          <Pressable onPress={sendText} style={styles.send} accessibilityRole="button" accessibilityLabel="Send">
            <Text style={{ color: '#fff', fontWeight: '700' }}>Send</Text>
          </Pressable>
        ) : (
          <VoiceRecordButton onRecorded={sendVoice} />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  headerTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  headerSub: { fontSize: 12, color: colors.muted },
  sender: { fontSize: 12, fontWeight: '600', color: colors.accent, paddingLeft: 4 },
  bubble: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10 },
  mine: { backgroundColor: colors.accent, borderTopRightRadius: 4 },
  theirs: { backgroundColor: colors.card, borderTopLeftRadius: 4 },
  body: { fontSize: 16, lineHeight: 22, color: colors.ink },
  meta: { fontSize: 11, color: colors.muted },
  uploading: { textAlign: 'center', color: colors.muted, paddingVertical: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 10, paddingTop: 10, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line },
  input: { flex: 1, minHeight: touch, maxHeight: 120, borderRadius: 22, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 10, fontSize: 16 },
  iconBtn: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' },
  send: { height: 48, paddingHorizontal: 16, borderRadius: 24, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
});
