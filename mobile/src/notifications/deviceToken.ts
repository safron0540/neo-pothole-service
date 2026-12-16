import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { registerDeviceToken, unregisterDeviceToken } from '../api';

const DEVICE_TOKENS_KEY = 'fcm_device_tokens';
let syncQueue: Promise<void> = Promise.resolve();
let activeToken: string | null = null;

async function loadKnownTokens(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(DEVICE_TOKENS_KEY);
  if (!raw) return [];
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || !value.every((token) => typeof token === 'string')) {
    throw new Error('Не удалось прочитать сохранённые токены уведомлений.');
  }
  return value;
}

async function saveKnownTokens(tokens: string[]): Promise<void> {
  if (tokens.length === 0) {
    await SecureStore.deleteItemAsync(DEVICE_TOKENS_KEY);
    return;
  }
  await SecureStore.setItemAsync(DEVICE_TOKENS_KEY, JSON.stringify(tokens));
}

export function syncDeviceToken(token: string): Promise<void> {
  const operation = syncQueue.catch(() => undefined).then(async () => {
    if (activeToken === token) return;

    const knownTokens = await loadKnownTokens();
    const nextTokens = [...new Set([...knownTokens, token])];
    await saveKnownTokens(nextTokens);
    await registerDeviceToken(token);

    for (const oldToken of knownTokens) {
      if (oldToken !== token) {
        await unregisterDeviceToken(oldToken);
      }
    }

    await saveKnownTokens([token]);
    activeToken = token;
  });
  syncQueue = operation;
  return operation;
}

export async function registerForPushNotifications(requestPermission: boolean): Promise<void> {
  if (Platform.OS !== 'android') return;

  await Notifications.setNotificationChannelAsync('default', {
    name: 'Уведомления о заявках',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#C42915',
  });

  let permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted && requestPermission) {
    permissions = await Notifications.requestPermissionsAsync();
  }
  if (!permissions.granted) return;

  const token = await Notifications.getDevicePushTokenAsync();
  if (token.type !== 'android') {
    throw new Error('Firebase Cloud Messaging доступен только в Android-сборке.');
  }
  await syncDeviceToken(token.data);
}

export async function unregisterCurrentDevice(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await syncQueue.catch(() => undefined);
  const knownTokens = await loadKnownTokens();
  for (const token of knownTokens) {
    await unregisterDeviceToken(token);
  }
  await saveKnownTokens([]);
  activeToken = null;
}
