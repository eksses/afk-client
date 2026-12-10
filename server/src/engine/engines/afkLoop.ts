import type { AfkPreset } from '../../types.js';

/**
 * Human-like movement so servers do not kick an idle connection.
 *
 * Front-facing in-game API is deliberately tiny: the loop only needs to know
 * how to look, jump, sneak and swing. Both Java and Bedrock engines implement
 * that through `AfkActor`.
 */
export interface AfkActor {
  look(yaw: number, pitch: number): void;
  jump(): void;
  setSneak(sneaking: boolean): void;
  walk(direction: 'forward' | 'back' | 'left' | 'right'): void;
  stopWalking(): void;
  swing(): void;
  yaw(): number;
}

const TICK_MS: Record<AfkPreset, number> = {
  look_jump: 8_000,
  sneak_walk: 6_000,
  auto_swing: 2_400,
  still: 30_000
};

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function normalPitch(): number {
  // Mostly near the horizon, occasionally looking down or up like a player.
  return Math.round(randomBetween(-20, 25));
}

export class AfkLoop {
  private timer: NodeJS.Timeout | null = null;
  private preset: AfkPreset;
  private sneaking = false;
  private walkingTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly actor: AfkActor,
    preset: AfkPreset,
    private readonly onNote: (note: string) => void = () => {}
  ) {
    this.preset = preset;
  }

  setPreset(preset: AfkPreset): void {
    this.preset = preset;
    this.restart();
  }

  start(): void {
    this.restart();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.walkingTimer) clearTimeout(this.walkingTimer);
    this.timer = null;
    this.walkingTimer = null;
    if (this.sneaking) {
      try {
        this.actor.setSneak(false);
      } catch {
        /* engine already gone */
      }
      this.sneaking = false;
    }
  }

  private restart(): void {
    this.stop();
    this.scheduleNext();
  }

  private scheduleNext(): void {
    this.timer = setTimeout(() => {
      try {
        this.tick();
      } catch {
        /* the bot went away between ticks */
      }
      this.scheduleNext();
    }, TICK_MS[this.preset] * randomBetween(0.75, 1.35));
  }

  private tick(): void {
    switch (this.preset) {
      case 'look_jump': {
        this.actor.look(randomBetween(-180, 180), normalPitch());
        if (Math.random() > 0.45) this.actor.jump();
        break;
      }
      case 'sneak_walk': {
        const direction = (['forward', 'back', 'left', 'right'] as const)[
          Math.floor(Math.random() * 4)
        ];
        this.actor.look(randomBetween(-180, 180), normalPitch());
        this.actor.walk(direction);
        this.actor.jump();
        this.walkingTimer = setTimeout(() => {
          try {
            this.actor.stopWalking();
          } catch {
            /* ignore */
          }
        }, 900);
        break;
      }
      case 'auto_swing': {
        // Fast enough to keep a mob/XP farm running, slow enough to look natural.
        this.actor.swing();
        break;
      }
      case 'still':
        break;
    }
  }

  setSneak(sneaking: boolean): void {
    this.sneaking = sneaking;
    this.actor.setSneak(sneaking);
  }

  describe(): string {
    switch (this.preset) {
      case 'look_jump':
        return 'Looking around and hopping now and then';
      case 'sneak_walk':
        return 'Sneaking and walking in small steps';
      case 'auto_swing':
        return 'Swinging arm at the farm spot';
      case 'still':
        return 'Standing still, no movement';
    }
  }
}
