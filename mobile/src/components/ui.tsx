import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { C, R } from '../theme';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function Screen({ title, subtitle, right, children, scroll = true }: { title: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode; scroll?: boolean }) {
  const header = (
    <View style={s.header}>
      <View style={{ flex: 1 }}>
        <Text style={s.title}>{title}</Text>
        {subtitle ? <Text style={s.subtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
  return (
    <SafeAreaView edges={['top']} style={s.screen}>
      {scroll ? (
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {header}
          {children}
        </ScrollView>
      ) : (
        <View style={[s.content, { flex: 1 }]}>
          {header}
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}

export function Card({ children, style, tone = 'card' }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: 'card' | 'forest' | 'well' }) {
  return <View style={[s.card, tone === 'forest' && s.forest, tone === 'well' && s.well, style]}>{children}</View>;
}

export function Label({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.label, style]}>{children}</Text>;
}

export function Muted({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.muted, style]}>{children}</Text>;
}

export function Badge({ children }: { children: React.ReactNode }) {
  return (
    <View style={s.badge}>
      <Text style={s.badgeText}>{children}</Text>
    </View>
  );
}

type BtnKind = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({ label, onPress, kind = 'secondary', icon, disabled, loading, style, compact }: { label: string; onPress?: () => void; kind?: BtnKind; icon?: IconName; disabled?: boolean; loading?: boolean; style?: StyleProp<ViewStyle>; compact?: boolean }) {
  const fg = kind === 'primary' ? C.shell : kind === 'danger' ? C.danger : kind === 'ghost' ? C.muted : C.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [s.btn, compact && s.btnCompact, s[kind], (disabled || loading) && { opacity: 0.45 }, pressed && { opacity: 0.75, transform: [{ scale: 0.98 }] }, style]}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <Ionicons name={icon} size={compact ? 14 : 16} color={fg} /> : null}
      <Text style={[s.btnText, compact && { fontSize: 13 }, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, active }: { icon: IconName; onPress: () => void; label: string; active?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8} style={({ pressed }) => [s.iconBtn, active && { backgroundColor: C.forest, borderColor: C.track }, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={17} color={active ? C.mint : C.muted} />
    </Pressable>
  );
}

export function Field({ label, hint, style, ...props }: TextInputProps & { label?: string; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Label>{label}</Label> : null}
      <TextInput placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} {...props} style={[s.input, props.multiline && { minHeight: 84, textAlignVertical: 'top' }, style]} />
      {hint ? <Muted style={{ fontSize: 12 }}>{hint}</Muted> : null}
    </View>
  );
}

export function Pills<T extends string>({ options, value, onChange, scroll }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; scroll?: boolean }) {
  const body = options.map((o) => {
    const on = o.id === value;
    return (
      <Pressable key={o.id} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onChange(o.id)} style={[s.pill, on && s.pillOn]}>
        <Text style={[s.pillText, on && { color: C.mint }]}>{o.label}</Text>
      </Pressable>
    );
  });
  return scroll ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {body}
    </ScrollView>
  ) : (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{body}</View>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.seg}>
      {options.map((o) => (
        <Pressable key={o.id} onPress={() => onChange(o.id)} style={[s.segItem, o.id === value && s.segOn]}>
          <Text style={[s.segText, o.id === value && { color: C.text }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Empty({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: 32, gap: 8 }}>
      <View style={s.emptyIcon}>
        <Ionicons name={icon} size={22} color={C.mint} />
      </View>
      <Text style={[s.h2, { textAlign: 'center' }]}>{title}</Text>
      <Muted style={{ textAlign: 'center', maxWidth: 280 }}>{body}</Muted>
    </Card>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.shell },
  content: { padding: 18, paddingBottom: 40, gap: 14, width: '100%', maxWidth: 640, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4, marginTop: 6 },
  title: { color: C.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.6 },
  subtitle: { color: C.muted, fontSize: 14, marginTop: 2 },
  h2: { color: C.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.2 },
  card: { backgroundColor: C.card, borderColor: C.border, borderWidth: 1, borderRadius: R.lg, padding: 16, gap: 12 },
  forest: { backgroundColor: C.forest, borderColor: 'rgba(142,214,203,0.18)' },
  well: { backgroundColor: C.well },
  label: { color: C.muted, fontSize: 12, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase' },
  muted: { color: C.muted, fontSize: 14, lineHeight: 20 },
  badge: { alignSelf: 'flex-start', backgroundColor: C.lilacBg, borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: C.lilac, fontSize: 12, fontWeight: '600' },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: R.md, paddingHorizontal: 16, paddingVertical: 12, borderWidth: 1 },
  btnCompact: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  btnText: { fontSize: 15, fontWeight: '600' },
  primary: { backgroundColor: C.mint, borderColor: C.mint },
  secondary: { backgroundColor: C.raised, borderColor: C.border },
  ghost: { backgroundColor: 'transparent', borderColor: C.border },
  danger: { backgroundColor: C.dangerBg, borderColor: 'rgba(255,143,133,0.2)' },
  iconBtn: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.raised, borderWidth: 1, borderColor: C.border },
  input: { backgroundColor: C.well, borderColor: C.border, borderWidth: 1, borderRadius: 14, color: C.text, fontSize: 15, paddingHorizontal: 14, paddingVertical: 12 },
  pill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: R.pill, backgroundColor: C.card, borderWidth: 1, borderColor: C.border },
  pillOn: { backgroundColor: C.forest, borderColor: C.track },
  pillText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  seg: { flexDirection: 'row', backgroundColor: C.well, borderRadius: 12, padding: 3, borderWidth: 1, borderColor: C.border },
  segItem: { flex: 1, paddingVertical: 7, alignItems: 'center', borderRadius: 9 },
  segOn: { backgroundColor: C.raised },
  segText: { color: C.muted, fontSize: 13, fontWeight: '600' },
  emptyIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: C.forest, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
