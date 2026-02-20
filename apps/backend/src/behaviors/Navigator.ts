import { Bot } from 'mineflayer';
import pkg from 'mineflayer-pathfinder';
const { pathfinder, Movements, goals } = pkg;

export class NavigatorBehavior {
    private bot: Bot;
    private movements: InstanceType<typeof Movements> | null = null;

    constructor(bot: Bot) {
        this.bot = bot;
        this.init();
    }

    private init() {
        try {
            this.bot.loadPlugin(pathfinder);
            this.bot.once('spawn', () => {
                const mcData = require('minecraft-data')(this.bot.version);
                this.movements = new Movements(this.bot);
                this.movements.canDig = true;
                this.movements.allow1by1towers = true;
                // @ts-ignore
                this.bot.pathfinder.setMovements(this.movements);
                console.log('🗺️ Navigator initialized');
            });
        } catch (e) {
            console.error('Failed to initialize pathfinder:', e);
        }
    }

    async goto(x: number, y: number, z: number): Promise<void> {
        // @ts-ignore
        if (!this.bot.pathfinder) throw new Error('Pathfinder not initialized');
        const goal = new goals.GoalBlock(x, y, z);
        // @ts-ignore
        await this.bot.pathfinder.goto(goal);
        console.log(`🗺️ Arrived at ${x}, ${y}, ${z}`);
    }

    async gotoNear(x: number, y: number, z: number, range: number = 2): Promise<void> {
        // @ts-ignore
        if (!this.bot.pathfinder) throw new Error('Pathfinder not initialized');
        const goal = new goals.GoalNear(x, y, z, range);
        // @ts-ignore
        await this.bot.pathfinder.goto(goal);
    }

    async followPlayer(username: string): Promise<void> {
        // @ts-ignore
        if (!this.bot.pathfinder) throw new Error('Pathfinder not initialized');

        const player = this.bot.players[username]?.entity;
        if (!player) throw new Error(`Player ${username} not found nearby`);

        const goal = new goals.GoalFollow(player, 2);
        // @ts-ignore
        this.bot.pathfinder.setGoal(goal, true);
        console.log(`🗺️ Following player ${username}`);
    }

    async lookAt(username: string): Promise<void> {
        const player = this.bot.players[username]?.entity;
        if (!player) throw new Error(`Player ${username} not found nearby`);
        await this.bot.lookAt(player.position.offset(0, player.height, 0));
    }

    async followEntity(entityId: number): Promise<void> {
        // @ts-ignore  
        if (!this.bot.pathfinder) throw new Error('Pathfinder not initialized');
        const entity = this.bot.entities[entityId];
        if (!entity) throw new Error('Entity not found');
        const goal = new goals.GoalFollow(entity, 2);
        // @ts-ignore
        this.bot.pathfinder.setGoal(goal, true);
    }

    stop() {
        // @ts-ignore
        if (this.bot.pathfinder) {
            // @ts-ignore
            this.bot.pathfinder.stop();
        }
    }

    getMovements(): InstanceType<typeof Movements> | null {
        return this.movements;
    }
}
