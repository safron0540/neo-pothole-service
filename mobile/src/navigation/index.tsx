import React, { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { errorMessage } from '../api';
import { AppHeader } from '../components/AppHeader';
import { TabBar } from '../components/TabBar';
import { useAuth } from '../store/AuthContext';
import { colors } from '../theme';
import LoginScreen from '../screens/auth/LoginScreen';
import RegisterScreen from '../screens/auth/RegisterScreen';
import MapScreen from '../screens/map/MapScreen';
import MyReportsScreen from '../screens/my-reports/MyReportsScreen';
import NewReportScreen from '../screens/create-report/NewReportScreen';
import ReportDetailsScreen from '../screens/report-details/ReportDetailsScreen';
import ProfileScreen from '../screens/profile/ProfileScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();
const navigationRef = createNavigationContainerRef<any>();

function Tabs() {
  return (
    <Tab.Navigator
      initialRouteName="Map"
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ header: () => <AppHeader /> }}
    >
      <Tab.Screen name="Map" component={MapScreen} />
      <Tab.Screen name="MyReports" component={MyReportsScreen} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  const { isAuthed, isReady } = useAuth();
  const navigationReady = useRef(false);
  const authenticated = useRef(isAuthed);
  const pendingRequestId = useRef<number | null>(null);
  const handledNotificationIds = useRef(new Set<string>());

  const openPendingRequest = useCallback(() => {
    const requestId = pendingRequestId.current;
    if (!authenticated.current || !navigationReady.current || requestId === null || !navigationRef.isReady()) {
      return;
    }
    pendingRequestId.current = null;
    navigationRef.navigate('ReportDetails', { id: requestId });
  }, []);

  useEffect(() => {
    let active = true;
    const handleResponse = (response: Notifications.NotificationResponse) => {
      const notificationId = response.notification.request.identifier;
      if (handledNotificationIds.current.has(notificationId)) return;
      handledNotificationIds.current.add(notificationId);

      const requestId = Number(response.notification.request.content.data?.request_id);
      if (Number.isSafeInteger(requestId) && requestId > 0) {
        pendingRequestId.current = requestId;
        openPendingRequest();
      }
      Notifications.clearLastNotificationResponseAsync().catch((error: unknown) => {
        Alert.alert('Не удалось обработать уведомление', errorMessage(error));
      });
    };

    const responseListener = Notifications.addNotificationResponseReceivedListener(handleResponse);
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (active && response) handleResponse(response);
      })
      .catch((error: unknown) => {
        if (active) Alert.alert('Не удалось прочитать уведомление', errorMessage(error));
      });

    return () => {
      active = false;
      responseListener.remove();
    };
  }, [openPendingRequest]);

  useEffect(() => {
    authenticated.current = isAuthed;
    if (isAuthed) openPendingRequest();
  }, [isAuthed, openPendingRequest]);

  if (!isReady) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => {
        navigationReady.current = true;
        openPendingRequest();
      }}
    >
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {isAuthed ? (
          <>
            <Stack.Screen name="Tabs" component={Tabs} />
            <Stack.Screen name="NewReport" component={NewReportScreen} />
            <Stack.Screen name="ReportDetails" component={ReportDetailsScreen} />
            <Stack.Screen name="Profile" component={ProfileScreen} options={{ presentation: 'modal' }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Register" component={RegisterScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
});
