import { Expo, type ExpoPushMessage } from 'expo-server-sdk';
import { config } from './config.js';
import { query } from './db.js';

const expo = new Expo({ accessToken: config.expoAccessToken });

/**
 * Wakes offline devices. The notification carries the sender's name only,
 * never message content: content stays end-to-end encrypted.
 */
export async function notifyDevices(deviceIds: string[], senderName: string, conversationId: string) {
  if (deviceIds.length === 0) return;
  const rows = await query<{ push_token: string }>(
    `SELECT push_token FROM device WHERE id = ANY($1) AND status = 'active' AND push_token IS NOT NULL`,
    [deviceIds],
  );
  const messages: ExpoPushMessage[] = rows
    .filter((r) => Expo.isExpoPushToken(r.push_token))
    .map((r) => ({
      to: r.push_token,
      title: 'KinChat',
      body: `New message from ${senderName}`,
      sound: 'default',
      data: { conversationId },
    }));
  for (const chunk of expo.chunkPushNotifications(messages)) {
    try {
      await expo.sendPushNotificationsAsync(chunk);
    } catch (err) {
      console.error('push failed', err);
    }
  }
}
