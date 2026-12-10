import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle
} from 'react-native';
import { theme } from './theme';
import type { BotStatus } from './state';

/** A card. White on canvas, one hairline, no shadow. */
export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Section({ children }: { children: React.ReactNode }) {
  return <View style={styles.section}>{children}</View>;
}

export function Title({ children }: { children: React.ReactNode }) {
  return <Text style={theme.type.title}>{children}</Text>;
}

export function Heading({ children }: { children: React.ReactNode }) {
  return <Text style={theme.type.heading}>{children}</Text>;
}

export function Body({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <Text style={[theme.type.body, muted ? { color: theme.color.muted } : null]}>{children}</Text>;
}

export function Small({ children }: { children: React.ReactNode }) {
  return <Text style={theme.type.small}>{children}</Text>;
}

const STATUS: Record<BotStatus, { label: string; ink: string; wash: string }> = {
  online: { label: 'Online', ink: theme.color.live, wash: theme.color.liveWash },
  connecting: { label: 'Connecting', ink: theme.color.wait, wash: theme.color.waitWash },
  reconnecting: { label: 'Reconnecting', ink: theme.color.wait, wash: theme.color.waitWash },
  needs_attention: { label: 'Needs you', ink: theme.color.stop, wash: theme.color.stopWash },
  offline: { label: 'Offline', ink: theme.color.muted, wash: theme.color.surface2 }
};

/** Status is a dot plus a word: colour alone is not a label. */
export function StatusPill({ status }: { status: BotStatus }) {
  const tone = STATUS[status] ?? STATUS.offline;
  return (
    <View style={[styles.pill, { backgroundColor: tone.wash }]}>
      <View style={[styles.dot, { backgroundColor: tone.ink }]} />
      <Text style={[styles.pillText, { color: tone.ink }]}>{tone.label}</Text>
    </View>
  );
}

export function statusTone(status: BotStatus) {
  return STATUS[status] ?? STATUS.offline;
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  disabled?: boolean;
  busy?: boolean;
};

export function Button({ label, onPress, variant = 'secondary', disabled, busy }: ButtonProps) {
  const palette = {
    primary: { background: theme.color.brand, border: theme.color.brand, text: '#FFFFFF' },
    secondary: { background: theme.color.surface, border: theme.color.line, text: theme.color.ink },
    quiet: { background: 'transparent', border: 'transparent', text: theme.color.muted },
    danger: { background: theme.color.stopWash, border: theme.color.stopWash, text: theme.color.stop }
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled || busy) }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => [
        styles.button,
        {
          backgroundColor: palette.background,
          borderColor: palette.border,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1
        }
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.text} />
      ) : (
        <Text style={[styles.buttonText, { color: palette.text }]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  ...input
}: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ marginBottom: theme.space(3) }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        {...input}
        placeholderTextColor={theme.color.muted}
        style={[styles.input, input.style]}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** A row of choices; one is always selected and states it out loud. */
export function Segments<T extends string>({
  options,
  value,
  onChange
}: {
  options: { value: T; label: string; hint?: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.segments}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text style={[styles.segmentLabel, selected && { color: theme.color.brand }]}>
              {option.label}
            </Text>
            {option.hint ? <Text style={styles.segmentHint}>{option.hint}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

/** A skeleton holds its final height, so nothing jumps when data lands. */
export function SkeletonRow() {
  return (
    <Card>
      <View style={{ height: 18, width: '45%', backgroundColor: theme.color.surface2, borderRadius: 6 }} />
      <View
        style={{
          height: 13,
          width: '65%',
          backgroundColor: theme.color.surface2,
          borderRadius: 6,
          marginTop: theme.space(2)
        }}
      />
    </Card>
  );
}

export function Empty({
  title,
  line,
  action
}: {
  title: string;
  line: string;
  action?: React.ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyLine}>{line}</Text>
      {action ? <View style={{ marginTop: theme.space(4) }}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.color.surface,
    borderRadius: theme.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.line,
    padding: theme.space(4),
    marginBottom: theme.space(3)
  },
  section: { marginBottom: theme.space(5) },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space(2.5),
    paddingVertical: theme.space(1),
    borderRadius: theme.radius.pill
  },
  pillText: { fontSize: 12.5, fontWeight: '600' },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: theme.space(1.5) },
  button: {
    minHeight: theme.touch,
    paddingHorizontal: theme.space(4),
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center'
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
  fieldLabel: {
    fontSize: 13,
    color: theme.color.muted,
    marginBottom: theme.space(1.5),
    fontWeight: '500'
  },
  input: {
    minHeight: theme.touch,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.line,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.space(3),
    paddingVertical: theme.space(2),
    fontSize: 15,
    color: theme.color.ink,
    backgroundColor: theme.color.surface
  },
  hint: { fontSize: 12.5, color: theme.color.muted, marginTop: theme.space(1.5) },
  segments: {
    flexDirection: 'row',
    backgroundColor: theme.color.surface2,
    borderRadius: theme.radius.md,
    padding: theme.space(1),
    gap: theme.space(1)
  },
  segment: {
    flex: 1,
    minHeight: 52,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.space(1.5)
  },
  segmentSelected: { backgroundColor: theme.color.surface },
  segmentLabel: { fontSize: 14, fontWeight: '600', color: theme.color.muted },
  segmentHint: { fontSize: 11.5, color: theme.color.muted, marginTop: 2 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.color.line },
  empty: {
    alignItems: 'center',
    paddingVertical: theme.space(12),
    paddingHorizontal: theme.space(6)
  },
  emptyTitle: { fontSize: 17, fontWeight: '600', color: theme.color.ink, marginBottom: theme.space(2) },
  emptyLine: { fontSize: 14, color: theme.color.muted, textAlign: 'center', lineHeight: 21 }
});
