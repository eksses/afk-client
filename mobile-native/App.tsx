import React, { useMemo, useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View
} from 'react-native';
import { theme } from './src/theme';
import { Button, Card, Empty, Heading, SkeletonRow, Small, Title } from './src/ui';
import { useApp } from './src/state';
import { hasNativeEngine } from './src/native';
import { BotCard } from './src/screens/BotCard';
import { AddBotSheet } from './src/screens/AddBotSheet';
import { BotDetail } from './src/screens/BotDetail';
import { Settings } from './src/screens/Settings';

/**
 * Three screens, one of which is a list.
 *
 * The home screen answers one question — are my bots up? — and offers exactly
 * one way forward. Nothing else earns its place above the fold.
 */
export default function App() {
  const { state, actions } = useApp();
  const [tab, setTab] = useState<'bots' | 'settings'>('bots');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [where, setWhere] = useState<'phone' | 'cloud'>('phone');

  const bots = where === 'phone' ? state.bots : state.cloudBots;
  const online = bots.filter((bot) => bot.status === 'online').length;
  const running = bots.filter((bot) => bot.status !== 'offline').length;

  const openBot = useMemo(() => bots.find((bot) => bot.id === openId) ?? null, [bots, openId]);

  const headline = useMemo(() => {
    if (!state.ready) return 'Starting up';
    if (!bots.length) return 'No bots yet';
    if (online === bots.length) return bots.length === 1 ? 'Your bot is online' : 'All bots are online';
    if (running === 0) return 'Nothing running';
    return `${online} of ${bots.length} online`;
  }, [state.ready, bots.length, online, running]);

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="dark-content" backgroundColor={theme.color.canvas} />

      {tab === 'bots' ? (
        <ScrollView contentContainerStyle={styles.page}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Small>{where === 'phone' ? 'This phone' : 'Cloud server'}</Small>
              <Title>{headline}</Title>
            </View>
            {bots.length ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add a bot"
                onPress={() => setAdding(true)}
                style={styles.addButton}
              >
                <Text style={styles.addText}>New</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.switcher}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: where === 'phone' }}
              onPress={() => setWhere('phone')}
              style={[styles.switchTab, where === 'phone' && styles.switchOn]}
            >
              <Text style={[styles.switchText, where === 'phone' && styles.switchTextOn]}>On this phone</Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: where === 'cloud' }}
              onPress={() => setWhere('cloud')}
              style={[styles.switchTab, where === 'cloud' && styles.switchOn]}
            >
              <Text style={[styles.switchText, where === 'cloud' && styles.switchTextOn]}>Cloud</Text>
            </Pressable>
          </View>

          {state.notice ? (
            <Pressable onPress={actions.dismissNotice} style={styles.notice} accessibilityRole="button">
              <Text style={styles.noticeText}>{state.notice.message}</Text>
              <Text style={styles.noticeDismiss}>Dismiss</Text>
            </Pressable>
          ) : null}

          {!state.ready ? (
            <>
              <SkeletonRow />
              <SkeletonRow />
            </>
          ) : bots.length === 0 ? (
            where === 'phone' ? (
              <Empty
                title="No bots on this phone"
                line="A bot keeps a Minecraft account in one place while you are away. It runs here, not on someone else's computer."
                action={<Button label="Create your first bot" variant="primary" onPress={() => setAdding(true)} />}
              />
            ) : state.cloud.signedIn ? (
              <Empty
                title="No bots on your server"
                line="Bots added here keep running on your cloud server, even when this phone is off."
                action={<Button label="Add a cloud bot" variant="primary" onPress={() => setAdding(true)} />}
              />
            ) : (
              <Empty
                title="Connect your server"
                line="Sign in to the official server, or your own, to manage bots that stay online without this phone."
                action={
                  <Button
                    label="Go to Settings"
                    variant="primary"
                    onPress={() => {
                      setTab('settings');
                    }}
                  />
                }
              />
            )
          ) : (
            <>
              {bots.map((bot) => (
                <BotCard
                  key={bot.id}
                  bot={bot}
                  onOpen={() => setOpenId(bot.id)}
                  onToggle={() =>
                    bot.status === 'offline'
                      ? bot.where === 'cloud'
                        ? actions.cloudStart(bot.id)
                        : actions.start(bot.id)
                      : bot.where === 'cloud'
                        ? actions.cloudStop(bot.id)
                        : actions.stop(bot.id)
                  }
                />
              ))}

              {where === 'phone' && bots.length > 1 ? (
                <View style={styles.bulk}>
                  <Button label="Start all" onPress={actions.startAll} />
                  <Button label="Stop all" variant="quiet" onPress={actions.stopAll} />
                </View>
              ) : null}
            </>
          )}

          {where === 'phone' && hasNativeEngine ? (
            <Text style={styles.footnote}>
              Runs in the background. Keep the notification visible so Android lets it continue.
            </Text>
          ) : null}
          {where === 'cloud' && state.cloud.url ? (
            <Text style={styles.footnote}>{state.cloud.url}</Text>
          ) : null}
        </ScrollView>
      ) : (
        <Settings defaults={state.defaults} cloud={state.cloud} actions={actions} />
      )}

      <View style={styles.tabBar}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'bots' }}
          onPress={() => setTab('bots')}
          style={styles.tabButton}
        >
          <View style={[styles.tabDot, tab === 'bots' && { backgroundColor: theme.color.brand }]} />
          <Text style={[styles.tabLabel, tab === 'bots' && styles.tabLabelOn]}>Bots</Text>
        </Pressable>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === 'settings' }}
          onPress={() => setTab('settings')}
          style={styles.tabButton}
        >
          <View style={[styles.tabDot, tab === 'settings' && { backgroundColor: theme.color.brand }]} />
          <Text style={[styles.tabLabel, tab === 'settings' && styles.tabLabelOn]}>Settings</Text>
        </Pressable>
      </View>

      <AddBotSheet
        visible={adding}
        onClose={() => setAdding(false)}
        servers={state.servers}
        presets={state.presets}
        defaults={state.defaults}
        cloudSignedIn={state.cloud.signedIn}
        actions={actions}
      />

      {openBot ? (
        <BotDetail
          bot={openBot}
          chats={state.chats[openBot.id] ?? []}
          logs={state.logs[openBot.id] ?? []}
          actions={actions}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.canvas },
  page: { padding: theme.space(5), paddingBottom: theme.space(8) },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: theme.space(5)
  },
  addButton: {
    minHeight: 36,
    paddingHorizontal: theme.space(4),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.color.brand,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: theme.space(2)
  },
  addText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  switcher: {
    flexDirection: 'row',
    backgroundColor: theme.color.surface2,
    borderRadius: theme.radius.md,
    padding: theme.space(1),
    marginBottom: theme.space(4),
    gap: theme.space(1)
  },
  switchTab: {
    flex: 1,
    minHeight: 38,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  switchOn: { backgroundColor: theme.color.surface },
  switchText: { fontSize: 14, fontWeight: '500', color: theme.color.muted },
  switchTextOn: { color: theme.color.ink, fontWeight: '600' },
  notice: {
    backgroundColor: theme.color.stopWash,
    borderRadius: theme.radius.md,
    padding: theme.space(3),
    marginBottom: theme.space(4),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space(3)
  },
  noticeText: { flex: 1, color: theme.color.stop, fontSize: 13.5, lineHeight: 19 },
  noticeDismiss: { color: theme.color.stop, fontSize: 13, fontWeight: '600' },
  bulk: { flexDirection: 'row', gap: theme.space(2), marginTop: theme.space(1) },
  footnote: {
    marginTop: theme.space(5),
    fontSize: 12.5,
    color: theme.color.muted,
    textAlign: 'center',
    lineHeight: 18
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.color.line,
    backgroundColor: theme.color.surface,
    paddingBottom: theme.space(2)
  },
  tabButton: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 54, gap: 5 },
  tabDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'transparent' },
  tabLabel: { fontSize: 12.5, color: theme.color.muted, fontWeight: '500' },
  tabLabelOn: { color: theme.color.ink, fontWeight: '600' }
});
