import { Bot } from 'mineflayer';

export class AutoClickerBehavior {
    private bot: Bot;
    private config: {
        interval?: number;
        swingAlways?: boolean;
    };
    private active = false;
    private intervalTimer: NodeJS.Timeout | null = null;
    private startPosition: import('vec3').Vec3 | null = null;

    constructor(bot: Bot, config: any = {}) {
        this.bot = bot;
        this.config = {
            interval: config.interval || 600, // 600ms default sword cooldown
            swingAlways: config.swingAlways !== false, // Swing even if no target is perfectly visible
        };
    }

    start() {
        if (this.active) return;
        this.active = true;
        this.startPosition = this.bot.entity.position.clone();
        console.log(`⚔️ AutoClicker started at ${this.startPosition}`);

        this.intervalTimer = setInterval(() => {
            if (!this.active) return;
            this.tick();
        }, this.config.interval || 600);
    }

    stop() {
        this.active = false;
        if (this.intervalTimer) {
            clearInterval(this.intervalTimer);
            this.intervalTimer = null;
        }
        console.log('⚔️ AutoClicker stopped');
    }

    private async tick() {
        try {
            const target = this.findTarget();

            if (target) {
                // optionally look at it? (most XP farms just face one direction)
                await this.equipBestSword();
                await this.bot.attack(target);
            } else if (this.config.swingAlways) {
                await this.bot.swingArm('right');
            }
        } catch (e) {
            // Ignore combat errors to prevent crashing the tick loop
        }
    }

    private findTarget(): any {
        const entities = Object.values(this.bot.entities);
        let closest: any = null;
        let closestDist = Infinity;

        // Attack range for standing still is roughly 4 blocks in Minecraft
        const maxRange = 4;

        for (const entity of entities) {
            if (!entity || entity === this.bot.entity) continue;

            // Attack any non-player living entity in range (mobs, animals, etc)
            if (entity.type === 'player') continue;
            if (entity.type !== 'mob' && entity.type !== 'hostile') continue;

            const dist = this.bot.entity.position.distanceTo(entity.position);

            // Limit distance slightly from where we started to avoid wandering entities
            const distFromStart = this.startPosition ? this.startPosition.distanceTo(entity.position) : dist;

            if (dist <= maxRange && distFromStart <= maxRange && dist < closestDist) {
                closest = entity;
                closestDist = dist;
            }
        }

        return closest;
    }

    private async equipBestSword() {
        // Similar best sword logic as Combat Behavior
        const swords = this.bot.inventory.items().filter(item =>
            item.name.includes('sword')
        );

        if (swords.length === 0) return;

        // Prioritize by material
        const priority: Record<string, number> = {
            netherite_sword: 6,
            diamond_sword: 5,
            iron_sword: 4,
            golden_sword: 3,
            stone_sword: 2,
            wooden_sword: 1,
        };

        swords.sort((a, b) => (priority[b.name] || 0) - (priority[a.name] || 0));

        const heldItem = this.bot.heldItem;
        if (heldItem?.name !== swords[0].name) {
            try {
                await this.bot.equip(swords[0], 'hand');
            } catch (e) {
                // ignore equip errors during combat ticks
            }
        }
    }
}
