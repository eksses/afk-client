import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Card, StatusPill, statusTone } from '../ui';
import { theme } from '../theme';
import type { Bot } from '../state';

/**
 * One bot, one card, one obvious action.
 *
 * The card never explains itself in a paragraph: status word, server, and the
 * single thing you can do right now. Everything else is a tap away in the
 * drawer.
 */
export function BotCard({
  bot,
  onOpen,
  onToggle,
  busy
}: {
  bot: Bot;
  onOpen: () => void;
  onToggle: () => void;
  busy?: boolean;
}) {
  const running = bot.status !== 'offline';
  const tone = statusTone(bot.status);

  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${bot.name}, ${tone.label}. Open details.`}
        onPress={onOpen}
        style={styles.head}
      >
        <View style={{ flex: 1, paddingRight: theme.space(3) }}>
          <Text style={styles.name} numberOfLines={1}>
            {bot.name}
          </Text>
          <Text style={styles.address} numberOfLines={1}>
            {bot.address}
            {bot.where === 'cloud' ? '  ·  Cloud' : ''}
          </Text>
        </View>
        <StatusPill status={bot.status} />
      </Pressable>

      {bot.detail ? (
        <Text style={[styles.detail, { color: tone.ink }]} numberOfLines={2}>
          {bot.detail}
        </Text>
      ) : null}

      {bot.status === 'online' && bot.vitals ? (
        <Text style={styles.vitals}>
          {typeof bot.vitals.health === 'number' ? `Health ${Math.round(bot.vitals.health)}` : ''}
          {typeof bot.vitals.food === 'number' ? `  ·  Food ${Math.round(bot.vitals.food)}` : ''}
          {typeof bot.vitals.ping === 'number' ? `  ·  ${Math.round(bot.vitals.ping)} ms` : ''}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={running ? `Stop ${bot.name}` : `Start ${bot.name}`}
          onPress={onToggle}
          disabled={busy}
          style={({ pressed }: { pressed: boolean }) => [
            styles.toggle,
            running ? styles.stop : styles.start,
            { opacity: busy ? 0.5 : pressed ? 0.85 : 1 }
          ]}
        >
          <Text style={[styles.toggleText, { color: running ? theme.color.stop : '#FFFFFF' }]}>
            {running ? 'Stop' : 'Start'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${bot.name}`}
          onPress={onOpen}
          style={({ pressed }: { pressed: boolean }) => [styles.secondary, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Text style={styles.secondaryText}>Chat & logs</Text>
        </Pressable>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', minHeight: theme.touch },
  name: { fontSize: 16.5, fontWeight: '600', color: theme.color.ink, letterSpacing: -0.2 },
  address: { fontSize: 13, color: theme.color.muted, marginTop: 2 },
  detail: { fontSize: 13, marginTop: theme.space(2), lineHeight: 18 },
  vitals: { fontSize: 12.5, color: theme.color.muted, marginTop: theme.space(2) },
  actions: { flexDirection: 'row', gap: theme.space(2), marginTop: theme.space(3.5) },
  toggle: {
    flex: 1,
    minHeight: theme.touch,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center'
  },
  start: { backgroundColor: theme.color.brand },
  stop: { backgroundColor: theme.color.stopWash },
  toggleText: { fontSize: 15, fontWeight: '600' },
  secondary: {
    flex: 1,
    minHeight: theme.touch,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.line,
    alignItems: 'center',
    justifyContent: 'center'
  },
  secondaryText: { fontSize: 15, fontWeight: '600', color: theme.color.ink }
});
