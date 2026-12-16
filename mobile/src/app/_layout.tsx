import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Tabs } from 'expo-router/js-tabs';
import { Ionicons } from '@expo/vector-icons';
import { StoreProvider, useStore } from '../lib/store';
import { C } from '../theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
const TABS: { name: string; title: string; icon: IconName; iconOn: IconName }[] = [
  { name: 'index', title: 'Dictate', icon: 'mic-outline', iconOn: 'mic' },
  { name: 'insights', title: 'Insights', icon: 'stats-chart-outline', iconOn: 'stats-chart' },
  { name: 'dictionary', title: 'Dictionary', icon: 'book-outline', iconOn: 'book' },
  { name: 'snippets', title: 'Snippets', icon: 'flash-outline', iconOn: 'flash' },
  { name: 'settings', title: 'Settings', icon: 'settings-outline', iconOn: 'settings' },
];

function AppTabs() {
  const { ready } = useStore();
  if (!ready)
    return (
      <View style={{ flex: 1, backgroundColor: C.shell, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={C.mint} />
      </View>
    );
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: C.shell },
        tabBarActiveTintColor: C.mint,
        tabBarInactiveTintColor: C.faint,
        tabBarStyle: { backgroundColor: C.shell, borderTopColor: C.border, borderTopWidth: 1, height: 64, paddingTop: 6 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{ title: t.title, tabBarIcon: ({ focused, color, size }) => <Ionicons name={focused ? t.iconOn : t.icon} color={color as string} size={size - 2} /> }}
        />
      ))}
      <Tabs.Screen name="auth-callback" options={{ href: null }} />
    </Tabs>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider style={{ backgroundColor: C.shell }}>
      <StoreProvider>
        <StatusBar style="light" />
        <AppTabs />
      </StoreProvider>
    </SafeAreaProvider>
  );
}
