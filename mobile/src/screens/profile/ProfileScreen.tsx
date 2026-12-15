import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, getMe } from '../../api';
import { Button } from '../../components/Button';
import { ScreenHeader } from '../../components/ScreenHeader';
import { useAuth } from '../../store/AuthContext';
import { colors, fontSize, radius } from '../../theme';
import type { MeProfile } from '../../api/types';

export default function ProfileScreen() {
  const { signOut } = useAuth();
  const [profile, setProfile] = useState<MeProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;
    getMe()
      .then((me) => {
        if (active) setProfile(me);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  function retry() {
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } catch (cause) {
      Alert.alert('Не удалось выйти из аккаунта', errorMessage(cause));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <View style={styles.flex}>
      <ScreenHeader title="Профиль" />
      {loading ? (
        <ActivityIndicator style={styles.loading} color={colors.primary} />
      ) : error ? (
        <View style={styles.message}>
          <Text style={styles.error}>{error}</Text>
          <Button title="Повторить" onPress={retry} />
        </View>
      ) : profile ? (
        <View style={styles.content}>
          <View style={styles.avatar}>
            <Ionicons name="person" size={40} color={colors.white} />
          </View>
          <Text style={styles.name}>{profile.first_name} {profile.last_name}</Text>
          <View style={styles.details}>
            <View style={styles.detail}>
              <Ionicons name="call-outline" size={20} color={colors.primary} />
              <View>
                <Text style={styles.label}>Телефон</Text>
                <Text style={styles.value}>{profile.phone ?? 'Не указан'}</Text>
              </View>
            </View>
            <View style={styles.detail}>
              <Ionicons name="mail-outline" size={20} color={colors.primary} />
              <View>
                <Text style={styles.label}>Электронная почта</Text>
                <Text style={styles.value}>{profile.login}</Text>
              </View>
            </View>
          </View>
          <Button
            title={signingOut ? 'Выходим…' : 'Выйти'}
            onPress={handleSignOut}
            disabled={signingOut}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.white },
  loading: { marginTop: 48 },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24 },
  error: { textAlign: 'center', color: colors.primary, fontSize: fontSize.sm },
  content: { alignItems: 'center', padding: 24 },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    marginTop: 20,
  },
  name: { marginTop: 16, fontSize: fontSize.xl, fontWeight: '700', color: colors.text },
  details: {
    width: '100%',
    marginTop: 28,
    marginBottom: 32,
    padding: 16,
    gap: 20,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSoft,
  },
  detail: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { fontSize: fontSize.xs + 1, color: colors.textMuted },
  value: { marginTop: 2, fontSize: fontSize.sm, color: colors.text },
});
