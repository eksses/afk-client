import React, { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native';
import { Button, Card, Heading, Segments, Small, StatusPill } from '../ui';
import { theme } from '../theme';
import type { AppActions, Bot } from '../state';

/**
 * The drawer for one bot: what it is doing, what it said, and one field to say
 * something back.
 *
 * Logs are the second tab, not the first — plain-language states belong on top,
 * and raw protocol noise is a developer concern. Chat is the default because
 * that is what people actually open this for.
 */
export function BotDetail({
  bot,
  chats,
  logs,
  actions,
  onClose
}: {
  bot: Bot;
  chats: { id: string; username: string; message: string; at?: string }[];
  logs: { id: string; line: string; at: string }[];
  actions: AppActions;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'chat' | 'logs'>('chat');
  const [draft, setDraft] = useState('');

  const transcript = useMemo(() => chats.slice(-120), [chats]);
  const history = useMemo(() => logs.slice(-200), [logs]);
  const running = bot.status !== 'offline';

  function send() {
    const text = draft.trim();
    if (!text) return;
    if (bot.where === 'cloud') actions.cloudChat(bot.id, text);
    else actions.chat(bot.id, text);
    setDraft('');
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={onClose}
            hitSlop={12}
            style={styles.back}
          >
            <Text style={styles.backText}>Back</Text>
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {bot.name}
          </Text>
          <StatusPill status={bot.status} />
        </View>

        <View style={styles.meta}>
          <Small>
            {bot.address} · {bot.where === 'cloud' ? 'Cloud server' : 'On this phone'}
          </Small>
          {bot.detail ? <Text style={styles.detail}>{bot.detail}</Text> : null}
        </View>

        <View style={styles.tabs}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'chat' }}
            onPress={() => setTab('chat')}
            style={[styles.tab, tab === 'chat' && styles.tabOn]}
          >
            <Text style={[styles.tabText, tab === 'chat' && styles.tabTextOn]}>Chat</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'logs' }}
            onPress={() => setTab('logs')}
            style={[styles.tab, tab === 'logs' && styles.tabOn]}
          >
            <Text style={[styles.tabText, tab === 'logs' && styles.tabTextOn]}>Logs</Text>
          </Pressable>
        </View>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={12}
        >
          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.list}>
            {tab === 'chat' ? (
              transcript.length ? (
                transcript.map((line, index) => (
                  <View key={`${line.id}-${index}`} style={styles.chatRow}>
                    <Text style={styles.chatName}>{line.username}</Text>
                    <Text style={styles.chatText}>{line.message}</Text>
                  </View>
                ))
              ) : (
                <View style={styles.quiet}>
                  <Text style={styles.quietTitle}>Nothing said yet</Text>
                  <Text style={styles.quietLine}>
                    Server chat shows up here. Saying something is optional.
                  </Text>
                </View>
              )
            ) : history.length ? (
              history.map((entry, index) => (
                <Text key={`${entry.at}-${index}`} style={styles.logLine}>
                  {new Date(entry.at).toLocaleTimeString()} {entry.line}
                </Text>
              ))
            ) : (
              <View style={styles.quiet}>
                <Text style={styles.quietTitle}>No entries yet</Text>
                <Text style={styles.quietLine}>
                  Raw connection details appear here when something needs a closer look.
                </Text>
              </View>
            )}
          </ScrollView>

          {tab === 'chat' ? (
            <View style={styles.composer}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder={running ? 'Say something' : 'Start the bot to chat'}
                placeholderTextColor={theme.color.muted}
                editable={running}
                style={styles.input}
                onSubmitEditing={send}
                returnKeyType="send"
              />
              <Button label="Send" variant="primary" onPress={send} disabled={!running || !draft.trim()} />
            </View>
          ) : (
            <View style={styles.composer}>
              <Card style={{ flex: 1, marginBottom: 0 }}>
                <Heading>Not sure what a line means?</Heading>
                <Small>
                  Plain-English status is at the top. Send those lines, not this list, when asking for help.
                </Small>
              </Card>
            </View>
          )}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.canvas },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space(3),
    paddingHorizontal: theme.space(4),
    paddingTop: theme.space(3),
    paddingBottom: theme.space(2)
  },
  back: { minHeight: theme.touch, justifyContent: 'center', paddingRight: theme.space(2) },
  backText: { fontSize: 15, color: theme.color.muted },
  title: { flex: 1, fontSize: 18, fontWeight: '600', color: theme.color.ink },
  meta: { paddingHorizontal: theme.space(4), paddingBottom: theme.space(3) },
  detail: { fontSize: 13.5, color: theme.color.wait, marginTop: theme.space(1.5) },
  tabs: {
    flexDirection: 'row',
    gap: theme.space(5),
    paddingHorizontal: theme.space(4),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.color.line
  },
  tab: { paddingVertical: theme.space(2.5), minHeight: theme.touch, justifyContent: 'center' },
  tabOn: { borderBottomWidth: 2, borderBottomColor: theme.color.brand },
  tabText: { fontSize: 15, color: theme.color.muted, fontWeight: '500' },
  tabTextOn: { color: theme.color.ink, fontWeight: '600' },
  list: { padding: theme.space(4), gap: theme.space(2) },
  chatRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chatName: { fontSize: 14, fontWeight: '600', color: theme.color.ink },
  chatText: { fontSize: 14, color: theme.color.ink, flexShrink: 1 },
  logLine: { ...theme.type.mono, lineHeight: 18 },
  quiet: { paddingVertical: theme.space(16), alignItems: 'center' },
  quietTitle: { fontSize: 16, fontWeight: '600', color: theme.color.ink, marginBottom: theme.space(2) },
  quietLine: { fontSize: 13.5, color: theme.color.muted, textAlign: 'center', paddingHorizontal: theme.space(8) },
  composer: {
    flexDirection: 'row',
    gap: theme.space(2),
    padding: theme.space(3),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.color.line,
    backgroundColor: theme.color.surface
  },
  input: {
    flex: 1,
    minHeight: theme.touch,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.line,
    paddingHorizontal: theme.space(3),
    fontSize: 15,
    color: theme.color.ink
  }
});
