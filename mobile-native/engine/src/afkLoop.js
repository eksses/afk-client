/**
 * Small, human-looking movement so the server does not kick an idle session.
 *
 * The phone trades battery for subtlety here: intervals are a little longer
 * than on a PC, and "Gentle" (the default) only looks around. Every action is
 * wrapped, because a bot can be closed mid-tick.
 */

const TICK_MS = {
  gentle: 12_000,
  look_jump: 10_000,
  sneak_walk: 9_000,
  auto_swing: 4_000,
  still: 30_000
};

export const PRESETS = [
  { id: 'gentle', label: 'Gentle', hint: 'Looks around now and then. Lowest battery use.' },
  { id: 'look_jump', label: 'Look and jump', hint: 'A hop every so often, like a bored player.' },
  { id: 'sneak_walk', label: 'Walk about', hint: 'Sneaks and takes a few steps. Very lively.' },
  { id: 'auto_swing', label: 'Swing', hint: 'Swings at the air to keep the session active.' },
  { id: 'still', label: 'Stay still', hint: 'No movement at all. Some servers kick for this.' }
];

const TICK_INTERVAL_FOR = (preset) => TICK_MS[preset] ?? TICK_MS.gentle;

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

export class AfkLoop {
  constructor(actor, preset = 'gentle', onNote = () => {}) {
    this.actor = actor;
    this.onNote = onNote;
    this.preset = preset;
    this.timer = null;
    this.walkTimer = null;
    this.sneaking = false;
    this.running = false;
  }

  start() {
    this.running = true;
    this.schedule();
  }

  stop() {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.walkTimer) clearTimeout(this.walkTimer);
    this.timer = null;
    this.walkTimer = null;
    if (this.sneaking) {
      this.safe(() => this.actor.setSneak(false));
      this.sneaking = false;
    }
    this.safe(() => this.actor.stopWalking());
  }

  setPreset(preset) {
    this.preset = preset;
    if (this.running) {
      this.stop();
      this.start();
    }
  }

  safe(action) {
    try {
      action();
    } catch {
      /* the bot went away between ticks */
    }
  }

  schedule() {
    if (!this.running) return;
    // A little jitter keeps a group of bots from moving in lockstep.
    const delay = TICK_INTERVAL_FOR(this.preset) * (0.85 + Math.random() * 0.3);
    this.timer = setTimeout(() => this.tick(), delay);
  }

  tick() {
    if (!this.running) return;
    const preset = this.preset;

    if (preset === 'still') {
      this.schedule();
      return;
    }

    // Looking around is part of every preset, and all of them cost nothing.
    const yaw = (this.safeYaw() + randomBetween(-35, 35)) * (Math.PI / 180);
    const pitch = Math.round(randomBetween(-18, 22)) * (Math.PI / 180);
    this.safe(() => this.actor.look(yaw, pitch));

    if (preset === 'look_jump') {
      this.safe(() => this.actor.jump());
    }

    if (preset === 'auto_swing') {
      this.safe(() => this.actor.swing());
    }

    if (preset === 'sneak_walk') {
      this.safe(() => {
        this.actor.setSneak(true);
      });
      this.sneaking = true;
      const direction = ['forward', 'back', 'left', 'right'][Math.floor(Math.random() * 4)];
      this.safe(() => this.actor.walk(direction));
      this.walkTimer = setTimeout(() => {
        this.safe(() => this.actor.stopWalking());
        this.safe(() => this.actor.setSneak(false));
        this.sneaking = false;
      }, 600 + Math.random() * 900);
    }

    this.schedule();
  }

  safeYaw() {
    try {
      return this.actor.yaw() ?? 0;
    } catch {
      return 0;
    }
  }
}
