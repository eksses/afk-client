import { Bot } from 'mineflayer';

export class CombatBehavior {
    private bot: Bot;
    private config: {
        attackRange?: number;
        targetHostile?: boolean;
        targetPlayers?: boolean;
        useSword?: boolean;
    };
    private active = false;
    private interval: NodeJS.Timeout | null = null;
    private startPosition: import('vec3').Vec3 | null = null;

    constructor(bot: Bot, config: any = {}) {
        this.bot = bot;
        this.config = {
            attackRange: config.attackRange || 4,
            targetHostile: config.targetHostile !== false,
            targetPlayers: config.targetPlayers || false,
            useSword: config.useSword !== false,
        };
    }

    start() {
        if (this.active) return;
        this.active = true;
        this.startPosition = this.bot.entity.position.clone();
        console.log(`⚔️ Combat module started at ${this.startPosition}`);

        this.interval = setInterval(() => {
            if (!this.active) return;
            this.tick();
        }, 500);
    }

    stop() {
        this.active = false;
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = null;
        }
        console.log('⚔️ Combat module stopped');
    }

    private async tick() {
        try {
            const target = this.findTarget();
            if (!target) return;

            // Equip best sword
            if (this.config.useSword) {
                await this.equipBestSword();
            }

            // Attack if in range
            const distance = this.bot.entity.position.distanceTo(target.position);
            if (distance <= (this.config.attackRange || 4)) {
                await this.bot.attack(target);
            }
        } catch (e) {
            // Ignore combat errors
        }
    }

    private findTarget(): any {
        const entities = Object.values(this.bot.entities);
        let closest: any = null;
        let closestDist = Infinity;

        const hostileMobs = [
            'zombie', 'skeleton', 'spider', 'cave_spider', 'creeper',
            'enderman', 'witch', 'blaze', 'ghast', 'magma_cube',
            'slime', 'phantom', 'drowned', 'husk', 'stray',
            'pillager', 'vindicator', 'ravager', 'wither_skeleton',
            'piglin_brute', 'hoglin', 'zoglin', 'warden',
        ];

        for (const entity of entities) {
            if (!entity || entity === this.bot.entity) continue;

            const isHostile = entity.mobType && hostileMobs.includes(entity.name?.toLowerCase() || '');
            const isPlayer = entity.type === 'player';

            if ((this.config.targetHostile && isHostile) || (this.config.targetPlayers && isPlayer)) {
                // Ensure target is within attack range from the starting position (AFK farm)
                const distFromStart = this.startPosition ? this.startPosition.distanceTo(entity.position) : 0;
                if (distFromStart > (this.config.attackRange || 4)) continue;

                const distToBot = this.bot.entity.position.distanceTo(entity.position);
                if (distToBot < closestDist) {
                    closest = entity;
                    closestDist = distToBot;
                }
            }
        }

        return closest;
    }

    private async equipBestSword() {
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
