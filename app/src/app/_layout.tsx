import { Stack } from 'expo-router';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { migrateDb } from '@/lib/localDb';
import { messenger } from '@/lib/messaging';
import { registerForPush } from '@/lib/push';
import { useSession } from '@/lib/session';
import { colors } from '@/theme';

/** Starts the encrypted message connection whenever someone is signed in. */
function Connection() {
  const db = useSQLiteContext();
  const session = useSession((s) => s.session);
  useEffect(() => {
    if (!session) return;
    messenger.start(db);
    void registerForPush();
    return () => messenger.stop();
  }, [db, session]);
  return null;
}

export default function RootLayout() {
  const { loaded, load } = useSession();
  useEffect(() => {
    void load();
  }, [load]);

  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <SQLiteProvider databaseName="kinchat.db" onInit={migrateDb}>
      <StatusBar style="dark" />
      <Connection />
      <Stack screenOptions={{ headerTintColor: colors.accent, headerTitleStyle: { color: colors.ink } }}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="join" options={{ headerShown: false }} />
        <Stack.Screen name="chats" options={{ title: 'Chats' }} />
        <Stack.Screen name="chat/[id]" options={{ title: '' }} />
        <Stack.Screen name="family" options={{ title: 'Family' }} />
        <Stack.Screen name="record-video" options={{ presentation: 'fullScreenModal', headerShown: false }} />
      </Stack>
    </SQLiteProvider>
  );
}
