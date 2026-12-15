import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { errorMessage, login, logout, register, setSessionExpiredHandler } from '../api';
import type { RegisterBody } from '../api/types';
import { clearTokens, getTokens, loadTokens } from '../api/tokens';
import { registerForPushNotifications, syncDeviceToken, unregisterCurrentDevice } from '../notifications/deviceToken';

interface AuthValue {
  isAuthed: boolean;
  isReady: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (body: RegisterBody) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [isAuthed, setAuthed] = useState(false);
  const [isReady, setReady] = useState(false);
  const pushSyncEnabled = useRef(false);

  useEffect(() => {
    let active = true;
    setSessionExpiredHandler(() => {
      if (active) setAuthed(false);
    });
    loadTokens()
      .then((tokens) => {
        if (active) setAuthed(Boolean(tokens));
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
      setSessionExpiredHandler(null);
    };
  }, []);

  useEffect(() => {
    if (!isAuthed || Platform.OS !== 'android') return;

    pushSyncEnabled.current = true;
    const showPushError = (error: unknown) => {
      if (pushSyncEnabled.current) {
        Alert.alert('Не удалось подключить push-уведомления', errorMessage(error));
      }
    };
    const syncCurrentToken = (requestPermission: boolean) => {
      registerForPushNotifications(requestPermission).catch(showPushError);
    };

    const tokenListener = Notifications.addPushTokenListener((token) => {
      if (pushSyncEnabled.current && token.type === 'android') {
        syncDeviceToken(token.data).catch(showPushError);
      }
    });
    const appStateListener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && pushSyncEnabled.current) {
        syncCurrentToken(false);
      }
    });

    syncCurrentToken(true);
    return () => {
      pushSyncEnabled.current = false;
      tokenListener.remove();
      appStateListener.remove();
    };
  }, [isAuthed]);

  async function signIn(email: string, password: string) {
    await login(email.trim(), password);
    setAuthed(true);
  }

  async function signUp(body: RegisterBody) {
    await register(body);
    setAuthed(true);
  }

  async function signOut() {
    pushSyncEnabled.current = false;
    const warnings: string[] = [];

    try {
      await unregisterCurrentDevice();
    } catch (error) {
      warnings.push(`Не удалось отвязать push-уведомления: ${errorMessage(error)}`);
    }

    const tokens = getTokens();
    try {
      if (tokens) await logout(tokens.refresh);
    } catch (error) {
      warnings.push(`Не удалось завершить сеанс на сервере: ${errorMessage(error)}`);
    } finally {
      await clearTokens();
      setAuthed(false);
    }

    if (warnings.length > 0) {
      Alert.alert('Вы вышли из аккаунта', warnings.join('\n\n'));
    }
  }

  const value = useMemo(
    () => ({ isAuthed, isReady, signIn, signUp, signOut }),
    [isAuthed, isReady],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth вне AuthProvider');
  return ctx;
}
