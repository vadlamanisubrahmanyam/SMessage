import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MediaRef } from '@/lib/localDb';
import { downloadDecrypted } from '@/lib/media';
import { colors } from '@/theme';

const SPEEDS = [1, 1.5, 2];

/** Downloads + decrypts once; until then shows a spinner (or a retry on failure). */
function useDecryptedUri(media: MediaRef) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    downloadDecrypted(media)
      .then((u) => alive && setUri(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [media, attempt]);
  return {
    uri,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((a) => a + 1);
    },
  };
}

const formatMs = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function VoiceNote({ media, mine }: { media: MediaRef; mine: boolean }) {
  const { uri, failed, retry } = useDecryptedUri(media);
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const [speed, setSpeed] = useState(1);

  const fg = mine ? '#fff' : colors.ink;
  if (failed) return <Retry onPress={retry} color={fg} />;

  const toggle = () => {
    if (status.playing) player.pause();
    else {
      if (status.didJustFinish || status.currentTime >= status.duration) player.seekTo(0);
      player.play();
    }
  };
  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    player.setPlaybackRate(next);
  };
  const progress = status.duration > 0 ? status.currentTime / status.duration : 0;

  return (
    <View style={styles.voice}>
      <Pressable
        onPress={toggle}
        disabled={!uri}
        style={[styles.play, { backgroundColor: mine ? '#ffffff33' : colors.accent }]}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause voice message' : 'Play voice message'}
      >
        {uri ? <Text style={styles.playIcon}>{status.playing ? '❚❚' : '▶'}</Text> : <ActivityIndicator color="#fff" />}
      </Pressable>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={[styles.track, { backgroundColor: mine ? '#ffffff55' : colors.line }]}>
          <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: mine ? '#fff' : colors.accent }]} />
        </View>
        <Text style={{ color: fg, fontSize: 12 }}>{formatMs((status.playing ? status.currentTime * 1000 : media.durationMs) ?? 0)}</Text>
      </View>
      <Pressable onPress={cycleSpeed} style={styles.speed} accessibilityRole="button" accessibilityLabel={`Playback speed ${speed}x`}>
        <Text style={{ color: fg, fontWeight: '700', fontSize: 12 }}>{speed}×</Text>
      </Pressable>
    </View>
  );
}

export function VideoNote({ media }: { media: MediaRef }) {
  const { uri, failed, retry } = useDecryptedUri(media);
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });
  if (failed) return <Retry onPress={retry} color={colors.ink} />;
  return (
    <View style={styles.videoWrap}>
      {uri ? (
        <VideoView player={player} style={styles.video} nativeControls contentFit="cover" />
      ) : (
        <ActivityIndicator color={colors.accent} />
      )}
    </View>
  );
}

function Retry({ onPress, color }: { onPress: () => void; color: string }) {
  return (
    <Pressable onPress={onPress} style={{ padding: 8 }} accessibilityRole="button">
      <Text style={{ color, fontWeight: '600' }}>Couldn’t load. Tap to retry</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  voice: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 230 },
  play: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  playIcon: { color: '#fff', fontSize: 15 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4 },
  speed: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  videoWrap: { width: 200, height: 200, borderRadius: 100, overflow: 'hidden', backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  video: { width: 200, height: 200 },
});
