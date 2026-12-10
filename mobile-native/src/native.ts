import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

/**
 * The only bridge between the interface and the phone.
 *
 * Everything about Minecraft, the network and the bot loop lives in Node; the
 * screen sends commands and renders what comes back. This file is that seam,
 * typed once so no screen has to guess at the wire format.
 */

/**
 * React Native's event emitter, typed loosely. The native side emits one
 * string per engine event; the store does the parsing.
 */
type EventEmitter = { addListener: (name: string, handler: (raw: string) => void) => { remove(): void } };

type NativeEngine = {
  start(): void;
  send(commandJson: string): void;
  getBackgroundStatus(): Promise<{
    batteryUnrestricted: boolean;
    notificationsAllowed: boolean;
    serviceRunning: boolean;
    sdk: number;
  }>;
  openBatterySettings(): void;
  openNotificationSettings(): void;
  setStartOnBoot(enabled: boolean): void;
  getStartOnBoot(): Promise<boolean>;
  stopService(): void;
};

const native: NativeEngine | undefined = NativeModules.AFKEngine;

const emitter = (native
  ? (new NativeEventEmitter(NativeModules.AFKEngine) as unknown as EventEmitter)
  : null);

/** True in a real build; false in the web preview and in tests. */
export const hasNativeEngine = Boolean(native) && Platform.OS === 'android';

export function startEngine(): void {
  native?.start();
}

export function sendCommand(command: Record<string, unknown>): void {
  native?.send(JSON.stringify(command));
}

export function onEngineEvent(handler: (raw: string) => void): () => void {
  if (!emitter) return () => {};
  const subscription = emitter.addListener('AFKEngineEvent', handler);
  return () => subscription.remove();
}

export const background = {
  status: () =>
    native?.getBackgroundStatus() ??
    Promise.resolve({
      batteryUnrestricted: true,
      notificationsAllowed: true,
      serviceRunning: false,
      sdk: 34
    }),
  openBatterySettings: () => native?.openBatterySettings(),
  openNotificationSettings: () => native?.openNotificationSettings(),
  setStartOnBoot: (enabled: boolean) => native?.setStartOnBoot(enabled),
  getStartOnBoot: () => native?.getStartOnBoot() ?? Promise.resolve(false),
  stopService: () => native?.stopService()
};
