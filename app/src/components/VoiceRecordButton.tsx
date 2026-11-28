import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useRef } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/theme';

const MAX_MS = 5 * 60 * 1000;
const MIN_MS = 700; // ignore accidental taps

/**
 * Hold to record, release to send. Voice notes use the low-quality AAC preset,
 * which is plenty for speech and keeps files small on mobile data.
 */
export function VoiceRecordButton({
  onRecorded,
  size = 48,
  label,
}: {
  onRecorded: (uri: string, durationMs: number) => void;
  size?: number;
  label?: string;
}) {
  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const state = useAudioRecorderState(recorder, 200);
  const startedAt = useRef(0);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function start() {
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Microphone needed', 'Allow microphone access in Settings to send voice messages.');
      return;
    }
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    startedAt.current = Date.now();
    stopTimer.current = setTimeout(() => void finish(), MAX_MS);
  }

  async function finish() {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    if (!recorder.isRecording) return;
    await recorder.stop();
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
    const duration = Date.now() - startedAt.current;
    if (recorder.uri && duration >= MIN_MS) onRecorded(recorder.uri, duration);
  }

  const seconds = Math.floor((state.durationMillis ?? 0) / 1000);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {state.isRecording && (
        <View style={styles.timer}>
          <View style={styles.dot} />
          <Text style={styles.timerText}>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </Text>
        </View>
      )}
      <Pressable
        onPressIn={() => void start()}
        onPressOut={() => void finish()}
        style={[
          styles.button,
          { width: size, height: size, borderRadius: size / 2 },
          state.isRecording && styles.recording,
          label ? { width: '100%', borderRadius: 24 } : null,
        ]}
        accessibilityRole="button"
        accessibilityLabel="Hold to record a voice message"
      >
        <Text style={[styles.icon, label ? { fontSize: 24 } : null]}>{label ?? '🎤'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  recording: { backgroundColor: colors.recording, transform: [{ scale: 1.15 }] },
  icon: { color: '#fff', fontSize: 20, fontWeight: '700' },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.recording },
  timerText: { fontSize: 16, fontWeight: '600', color: colors.ink },
});
