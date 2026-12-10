import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Field, Heading, Segments, Small } from '../ui';
import { theme } from '../theme';
import type { AppActions, Defaults, Preset, Server } from '../state';

type Where = 'phone' | 'cloud';

/**
 * Both ways of adding a bot, in one sheet.
 *
 * Two questions, in this order: where should it run, and which server. The
 * server address defaults to the one published in the repository, so the
 * common case is one tap. A custom address is always one field away.
 */
export function AddBotSheet({
  visible,
  onClose,
  servers,
  presets,
  defaults,
  cloudSignedIn,
  actions
}: {
  visible: boolean;
  onClose: () => void;
  servers: Server[];
  presets: Preset[];
  defaults: Defaults;
  cloudSignedIn: boolean;
  actions: AppActions;
}) {
  const [where, setWhere] = useState<Where>('phone');
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [preset, setPreset] = useState(presets[0]?.id ?? 'gentle');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const suggestions = useMemo(
    () => servers.filter((server) => server.edition === 'java').slice(0, 6),
    [servers]
  );

  function reset() {
    setAddress('');
    setName('');
    setUsername('');
    setPassword('');
    setError(null);
    setSaving(false);
  }

  function submit() {
    if (!address.trim()) {
      setError('Enter the server address, like play.example.net.');
      return;
    }
    if (!username.trim()) {
      setError('Enter the Minecraft name the bot should use.');
      return;
    }
    if (where === 'cloud' && !cloudSignedIn) {
      setError('Sign in to your server in Settings first, then add the bot here.');
      return;
    }
    setSaving(true);
    const bot = {
      address: address.trim(),
      name: name.trim() || username.trim(),
      username: username.trim(),
      password: password ? password : null,
      preset
    };
    if (where === 'cloud') {
      actions.cloudAddBot(bot);
    } else {
      actions.addBot(bot);
    }
    reset();
    onClose();
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Heading>New bot</Heading>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={12}>
              <Text style={styles.close}>Close</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={{ paddingBottom: theme.space(6) }} keyboardShouldPersistTaps="handled">
            <Segments
              value={where}
              onChange={(next) => {
                setWhere(next);
                setError(null);
              }}
              options={[
                { value: 'phone', label: 'On this phone', hint: 'Runs here, free' },
                { value: 'cloud', label: 'Cloud server', hint: cloudSignedIn ? 'Already online' : 'Sign in first' }
              ]}
            />

            {where === 'cloud' && !cloudSignedIn ? (
              <View style={styles.callout}>
                <Small>
                  Cloud bots run on your server, not here. Sign in from Settings first, then come back.
                </Small>
              </View>
            ) : null}

            <View style={{ marginTop: theme.space(5) }}>
              <Field
                label="Server address"
                value={address}
                onChangeText={setAddress}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="play.example.net"
                hint="Any Java server. Port is optional: 25565 is assumed."
              />
            </View>

            {suggestions.length ? (
              <View style={{ marginBottom: theme.space(4) }}>
                <Small>Or pick one</Small>
                <View style={styles.chips}>
                  {suggestions.map((server) => (
                    <Pressable
                      key={server.id}
                      accessibilityRole="button"
                      onPress={() => setAddress(server.address)}
                      style={[styles.chip, address === server.address && styles.chipSelected]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          address === server.address && { color: theme.color.brand }
                        ]}
                      >
                        {server.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            <Field
              label="Minecraft name"
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="AFK_Keeper"
              hint="3 to 16 letters, numbers or underscores."
            />
            <Field
              label="Name in the app (optional)"
              value={name}
              onChangeText={setName}
              placeholder="Night shift"
            />
            <Field
              label="Server password (optional)"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="Only for /login servers"
              hint="Stored on this phone only, and never shown again."
            />

            <Text style={styles.label}>What should it do?</Text>
            <View style={{ gap: theme.space(2) }}>
              {(presets.length ? presets : [{ id: 'gentle', name: 'Gentle', description: '' } as Preset]).map(
                (item) => {
                  const selected = item.id === preset;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => setPreset(item.id)}
                      style={[styles.preset, selected && styles.presetSelected]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.presetName, selected && { color: theme.color.brand }]}>
                          {item.name}
                        </Text>
                        {item.description ? <Text style={styles.presetHint}>{item.description}</Text> : null}
                      </View>
                      <View style={[styles.radio, selected && styles.radioOn]} />
                    </Pressable>
                  );
                }
              )}
            </View>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <View style={{ marginTop: theme.space(5) }}>
              <Button
                label={where === 'phone' ? 'Add and run here' : 'Add to cloud'}
                variant="primary"
                onPress={submit}
                busy={saving}
              />
              <View style={{ height: theme.space(2) }} />
              <Body muted>You can change any of this later.</Body>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(17,24,39,0.28)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: theme.color.canvas,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: theme.space(5),
    paddingTop: theme.space(2),
    maxHeight: '92%'
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.color.line,
    marginBottom: theme.space(3)
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.space(4)
  },
  close: { fontSize: 15, color: theme.color.muted, paddingVertical: theme.space(2) },
  callout: {
    backgroundColor: theme.color.waitWash,
    borderRadius: theme.radius.md,
    padding: theme.space(3),
    marginTop: theme.space(3)
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space(2), marginTop: theme.space(2) },
  chip: {
    minHeight: 36,
    paddingHorizontal: theme.space(3),
    borderRadius: theme.radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.line,
    backgroundColor: theme.color.surface,
    justifyContent: 'center'
  },
  chipSelected: { borderColor: theme.color.brand, backgroundColor: theme.color.brandWash },
  chipText: { fontSize: 13.5, color: theme.color.ink },
  label: { fontSize: 13, color: theme.color.muted, marginBottom: theme.space(2), fontWeight: '500' },
  preset: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: theme.space(4),
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.line,
    backgroundColor: theme.color.surface
  },
  presetSelected: { borderColor: theme.color.brand, backgroundColor: theme.color.brandWash },
  presetName: { fontSize: 15, fontWeight: '600', color: theme.color.ink },
  presetHint: { fontSize: 12.5, color: theme.color.muted, marginTop: 2 },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: theme.color.line,
    marginLeft: theme.space(3)
  },
  radioOn: { borderColor: theme.color.brand, borderWidth: 5 },
  error: {
    color: theme.color.stop,
    fontSize: 13.5,
    marginTop: theme.space(4),
    lineHeight: 19
  }
});
