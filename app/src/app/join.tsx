import { router } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError } from '@/lib/api';
import { getOrCreateIdentity } from '@/lib/crypto';
import { defaultServerUrl, useSession } from '@/lib/session';
import { colors, touch } from '@/theme';

const messages: Record<string, string> = {
  invalid_or_expired_code: 'That code is wrong or has expired. Ask your family admin for a new one.',
  already_bootstrapped: 'This server already has a family. Join with an invite code instead.',
};

export default function Join() {
  const save = useSession((s) => s.save);
  const [mode, setMode] = useState<'join' | 'create'>('join');
  const [serverUrl, setServerUrl] = useState(defaultServerUrl);
  const [code, setCode] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    name.trim().length > 0 && serverUrl.trim().length > 0 && (mode === 'join' ? /^\d{6}$/.test(code) : familyName.trim());

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const identity = await getOrCreateIdentity();
      const device = {
        displayName: name.trim(),
        identityPubKey: identity.publicKey,
        platform: Platform.OS === 'ios' ? ('ios' as const) : ('android' as const),
      };
      const url = serverUrl.trim().replace(/\/$/, '');
      const result =
        mode === 'join'
          ? await api.join(url, { ...device, code })
          : await api.bootstrap(url, { ...device, familyName: familyName.trim() });
      await save({ serverUrl: url, ...result });
      router.replace('/chats');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? (messages[err.code] ?? `Something went wrong (${err.code}).`)
          : 'Could not reach the family server. Check the address and your connection.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.logo}>
            <Text style={styles.logoText}>K</Text>
          </View>
          <Text style={styles.title}>{mode === 'join' ? 'Join your family' : 'Create your family'}</Text>
          <Text style={styles.subtitle}>
            {mode === 'join'
              ? 'Ask your family admin for a 6-digit invite code.'
              : 'You will be the family admin and can invite everyone else.'}
          </Text>

          {mode === 'join' ? (
            <Field label="Invite code">
              <TextInput
                style={[styles.input, styles.code]}
                value={code}
                onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                placeholder="000000"
                accessibilityLabel="Invite code"
              />
            </Field>
          ) : (
            <Field label="Family name">
              <TextInput
                style={styles.input}
                value={familyName}
                onChangeText={setFamilyName}
                placeholder="Sharma Family"
                accessibilityLabel="Family name"
              />
            </Field>
          )}

          <Field label="Your name">
            <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Asha" accessibilityLabel="Your name" />
          </Field>

          <Field label="Family server address">
            <TextInput
              style={styles.input}
              value={serverUrl}
              onChangeText={setServerUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Family server address"
            />
          </Field>

          {error && <Text style={styles.error}>{error}</Text>}

          <Pressable
            style={[styles.primary, !canSubmit && { opacity: 0.5 }]}
            disabled={!canSubmit || busy}
            onPress={submit}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>{mode === 'join' ? 'Join family' : 'Create family'}</Text>}
          </Pressable>

          <Pressable onPress={() => setMode(mode === 'join' ? 'create' : 'join')} style={styles.link} accessibilityRole="button">
            <Text style={styles.linkText}>{mode === 'join' ? 'Setting up for the first time? Create a family' : 'Have an invite code? Join instead'}</Text>
          </Pressable>

          <Text style={styles.footnote}>No phone number needed. Messages are end-to-end encrypted.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>{label.toUpperCase()}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6F7F8' },
  body: { padding: 24, gap: 20 },
  logo: { alignSelf: 'center', width: 72, height: 72, borderRadius: 20, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginTop: 24 },
  logoText: { color: '#fff', fontSize: 34, fontWeight: '700' },
  title: { fontSize: 28, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  subtitle: { fontSize: 15, color: colors.muted, textAlign: 'center', lineHeight: 22 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: '#fff', paddingHorizontal: 16, fontSize: 16, color: colors.ink },
  code: { fontSize: 26, letterSpacing: 8, textAlign: 'center', fontWeight: '600' },
  error: { color: colors.danger, fontSize: 15 },
  primary: { height: 56, borderRadius: 14, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  link: { minHeight: touch, alignItems: 'center', justifyContent: 'center' },
  linkText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  footnote: { fontSize: 13, color: colors.muted, textAlign: 'center' },
});
