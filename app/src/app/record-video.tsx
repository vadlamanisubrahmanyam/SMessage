import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { uploadEncrypted } from '@/lib/media';
import { messenger } from '@/lib/messaging';
import { colors } from '@/theme';

const MAX_SECONDS = 120;
/** Wall clock, read only from event handlers and timers, never during render. */
const clock = () => Date.now();

export default function RecordVideo() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const camera = useRef<CameraView>(null);
  const [camPerm, requestCam] = useCameraPermissions();
  const [micPerm, requestMic] = useMicrophonePermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [sending, setSending] = useState(false);
  const startedAt = useRef(0);

  useEffect(() => {
    if (camPerm && !camPerm.granted && camPerm.canAskAgain) void requestCam();
    if (micPerm && !micPerm.granted && micPerm.canAskAgain) void requestMic();
  }, [camPerm, micPerm, requestCam, requestMic]);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 250);
    return () => clearInterval(t);
  }, [recording]);

  async function start() {
    if (!camera.current) return;
    setRecording(true);
    startedAt.current = clock();
    setElapsed(0);
    try {
      // Resolves when stopRecording() is called or the 2-minute cap is reached.
      const result = await camera.current.recordAsync({ maxDuration: MAX_SECONDS });
      const durationMs = clock() - startedAt.current;
      setRecording(false);
      if (result?.uri) await send(result.uri, durationMs);
    } catch {
      setRecording(false);
      Alert.alert('Recording failed', 'Please try again.');
    }
  }

  async function send(uri: string, durationMs: number) {
    setSending(true);
    try {
      const media = await uploadEncrypted(uri, 'video/mp4', durationMs);
      await messenger.send(conversationId, { type: 'video', media });
      router.back();
    } catch {
      Alert.alert('Not sent', 'The video could not be uploaded. Check your connection and try again.');
      setSending(false);
    }
  }

  if (!camPerm?.granted || !micPerm?.granted) {
    return (
      <SafeAreaView style={[styles.screen, styles.center]}>
        <Text style={styles.text}>KinChat needs the camera and microphone to record a video message.</Text>
        <Pressable onPress={() => router.back()} style={styles.secondary} accessibilityRole="button">
          <Text style={styles.text}>Go back</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable onPress={() => (recording ? camera.current?.stopRecording() : router.back())} style={styles.round} accessibilityRole="button" accessibilityLabel="Cancel">
          <Text style={styles.text}>✕</Text>
        </Pressable>
        <Pressable
          onPress={() => setFacing(facing === 'front' ? 'back' : 'front')}
          disabled={recording}
          style={[styles.round, recording && { opacity: 0.4 }]}
          accessibilityRole="button"
          accessibilityLabel="Flip camera"
        >
          <Text style={styles.text}>⟲</Text>
        </Pressable>
      </View>

      <View style={styles.center}>
        <View style={styles.circle}>
          <CameraView ref={camera} style={StyleSheet.absoluteFill} mode="video" facing={facing} videoQuality="720p" />
        </View>
        <Text style={styles.timer}>
          {recording ? '● ' : ''}
          {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} / 2:00
        </Text>
      </View>

      <View style={styles.controls}>
        {sending ? (
          <ActivityIndicator color="#fff" size="large" />
        ) : (
          <Pressable
            onPress={() => (recording ? camera.current?.stopRecording() : void start())}
            style={styles.shutter}
            accessibilityRole="button"
            accessibilityLabel={recording ? 'Stop and send' : 'Start recording'}
          >
            <View style={recording ? styles.stopSquare : styles.recDot} />
          </Pressable>
        )}
        <Text style={styles.hint}>{recording ? 'Tap to stop and send' : 'Tap to record (up to 2 minutes)'}</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24 },
  text: { color: '#fff', fontSize: 16, textAlign: 'center' },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', padding: 20 },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#ffffff22', alignItems: 'center', justifyContent: 'center' },
  circle: { width: 300, height: 300, borderRadius: 150, overflow: 'hidden', borderWidth: 4, borderColor: '#14B8A6' },
  timer: { color: '#fff', fontSize: 18, fontWeight: '600' },
  controls: { alignItems: 'center', gap: 12, paddingBottom: 32 },
  shutter: { width: 84, height: 84, borderRadius: 42, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  recDot: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#EF4444' },
  stopSquare: { width: 32, height: 32, borderRadius: 6, backgroundColor: '#EF4444' },
  hint: { color: '#C9CED4', fontSize: 13 },
  secondary: { padding: 14, borderRadius: 12, backgroundColor: '#ffffff22' },
});
