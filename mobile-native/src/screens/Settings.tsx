import React, { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Button, Card, Field, Heading, Small } from '../ui';
import { theme } from '../theme';
import { background, hasNativeEngine } from '../native';
import type { AppActions, Defaults } from '../state';

/**
 * Settings, grouped by the three questions people actually have:
 * is it allowed to run in the background, where does the cloud address come
 * from, and what is stored here.
 */
export function Settings({
  defaults,
  cloud,
  actions
}: {
  defaults: Defaults;
  cloud: { url: string | null; email: string | null; signedIn: boolean };
  actions: AppActions;
}) {
  const [url, setUrl] = useState(cloud.url ?? defaults.cloudUrl ?? '');
  const [email, setEmail] = useState(cloud.email ?? '');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<{
    batteryUnrestricted: boolean;
    notificationsAllowed: boolean;
  } | null>(null);
  const [startOnBoot, setStartOnBoot] = useState(false);

  useEffect(() => {
    void background.status().then(setStatus);
    void background.getStartOnBoot().then(setStartOnBoot);
  }, []);

  useEffect(() => {
    if (cloud.url) setUrl(cloud.url);
  }, [cloud.url]);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={theme.type.title}>Settings</Text>
      <Text style={styles.lede}>Small choices, so the bots can stay up unattended.</Text>

      <Text style={styles.group}>Background</Text>
      <Card>
        <View style={styles.row}>
          <View style={{ flex: 1, paddingRight: theme.space(3) }}>
            <Heading>Stay awake</Heading>
            <Small>
              {status?.batteryUnrestricted
                ? 'Android is not allowed to pause this app.'
                : 'Android may pause bots to save battery. Allow unrestricted battery use.'}
            </Small>
          </View>
          {status?.batteryUnrestricted ? (
            <View style={styles.tick}>
              <Text style={styles.tickText}>On</Text>
            </View>
          ) : (
            <Button label="Allow" onPress={() => background.openBatterySettings()} />
          )}
        </View>

        <View style={styles.spacer} />

        <View style={styles.row}>
          <View style={{ flex: 1, paddingRight: theme.space(3) }}>
            <Heading>Notifications</Heading>
            <Small>
              {status?.notificationsAllowed === false
                ? 'Android hides the running notification. Bots still work, but the system may stop them.'
                : 'Shows a quiet notification while bots are on.'}
            </Small>
          </View>
          {status?.notificationsAllowed === false ? (
            <Button label="Allow" onPress={() => background.openNotificationSettings()} />
          ) : (
            <View style={styles.tick}>
              <Text style={styles.tickText}>On</Text>
            </View>
          )}
        </View>

        <View style={styles.spacer} />

        <View style={styles.row}>
          <View style={{ flex: 1, paddingRight: theme.space(3) }}>
            <Heading>Start after restart</Heading>
            <Small>Bring bots back when the phone reboots.</Small>
          </View>
          <Switch
            value={startOnBoot}
            onValueChange={(next: boolean) => {
              setStartOnBoot(next);
              background.setStartOnBoot(next);
            }}
            trackColor={{ true: theme.color.brand, false: theme.color.line }}
            thumbColor="#FFFFFF"
          />
        </View>
      </Card>

      <Text style={styles.group}>Cloud server</Text>
      <Card>
        <Small>
          {defaults.cloudLabel ?? 'The official server'} is filled in for you. Change the address to use your own
          AFK Studio server — it is the same project, running on your machine.
        </Small>
        <View style={styles.spacer} />
        <Field
          label="Address"
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="https://your-server.example.com"
          hint={
            defaults.fetchedFromRepo
              ? 'Checked against what this project publishes on GitHub.'
              : 'Using the address this build shipped with.'
          }
        />

        {cloud.signedIn ? (
          <>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Heading>Signed in</Heading>
                <Small>{cloud.email ?? 'This phone is connected.'}</Small>
              </View>
              <Button label="Sign out" variant="danger" onPress={() => actions.signOut()} />
            </View>
            <View style={styles.spacer} />
            <Button label="Reload cloud bots" onPress={() => actions.loadCloudBots()} />
          </>
        ) : (
          <>
            <Field
              label="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              placeholder="you@example.com"
            />
            <Field
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="••••••••"
              hint="Sent once to your server. Only the sign-in token stays on the phone."
            />
            <Button
              label="Sign in"
              variant="primary"
              onPress={() => actions.signIn(url.trim(), email.trim(), password)}
              disabled={!url.trim() || !email.trim() || !password}
            />
          </>
        )}
      </Card>

      <Text style={styles.group}>Your data</Text>
      <Card>
        <Heading>Everything stays on this phone</Heading>
        <Small>
          Bot names, addresses and passwords are kept in this app's private storage. Nothing is uploaded unless you
          sign in to a cloud server. Removing a bot deletes it for good.
        </Small>
        {!hasNativeEngine ? (
          <>
            <View style={styles.spacer} />
            <Small>This screen is a preview: the bot engine only runs in the installed Android app.</Small>
          </>
        ) : null}
        <View style={styles.spacer} />
        <Pressable
          accessibilityRole="link"
          onPress={() => defaults.links.selfHost && Linking.openURL(defaults.links.selfHost)}
        >
          <Text style={styles.link}>Run your own server</Text>
        </Pressable>
      </Card>

      <Text style={styles.footer}>AFK Studio for Android · 1.0.0</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: theme.space(5), paddingBottom: theme.space(10) },
  lede: { ...theme.type.small, marginTop: theme.space(1), marginBottom: theme.space(5) },
  group: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: theme.color.muted,
    marginBottom: theme.space(2),
    marginTop: theme.space(2)
  },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: theme.touch },
  spacer: { height: theme.space(4) },
  tick: {
    paddingHorizontal: theme.space(3),
    paddingVertical: theme.space(1.5),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.color.liveWash
  },
  tickText: { fontSize: 13, fontWeight: '600', color: theme.color.live },
  link: { fontSize: 14.5, color: theme.color.brand, fontWeight: '600' },
  footer: { textAlign: 'center', color: theme.color.muted, fontSize: 12.5, marginTop: theme.space(6) }
});
