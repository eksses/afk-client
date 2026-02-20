import { Bot } from 'mineflayer';
import pkg from 'mineflayer-pathfinder';
const { pathfinder, goals } = pkg;
import { Vec3 } from 'vec3';

interface TreeChopperConfig {
    enabled?: boolean;
    homePosition?: { x: number; y: number; z: number };
    woodType?: string; // oak, birch, spruce, dark_oak, acacia, jungle, mangrove, cherry, any
    searchRadius?: number;
    nightReturnCommand?: string; // custom command to run to go home at night
}

const WOOD_LOG_TYPES: Record<string, string[]> = {
    oak: ['oak_log'],
    birch: ['birch_log'],
    spruce: ['spruce_log'],
    dark_oak: ['dark_oak_log'],
    acacia: ['acacia_log'],
    jungle: ['jungle_log'],
    mangrove: ['mangrove_log'],
    cherry: ['cherry_log'],
    any: ['oak_log', 'birch_log', 'spruce_log', 'dark_oak_log', 'acacia_log', 'jungle_log', 'mangrove_log', 'cherry_log'],
};

export class TreeChopperBehavior {
    private bot: Bot;
    private config: TreeChopperConfig;
    private active = false;
    private loopTimeout: NodeJS.Timeout | null = null;
    private homePosition: Vec3 | null = null;
    private chestPositions: Vec3[] = [];

    constructor(bot: Bot, config: TreeChopperConfig = {}) {
        this.bot = bot;
        this.config = {
            searchRadius: config.searchRadius || 64,
            woodType: config.woodType || 'any',
            nightReturnCommand: config.nightReturnCommand || '',
            ...config,
        };

        if (config.homePosition) {
            this.homePosition = new Vec3(config.homePosition.x, config.homePosition.y, config.homePosition.z);
        }
    }

    start() {
        if (this.active) return;
        this.active = true;
        console.log('🪓 TreeChopper started');
        this.detectHomeFromSigns();
        this.loop();
    }

    stop() {
        this.active = false;
        if (this.loopTimeout) {
            clearTimeout(this.loopTimeout);
            this.loopTimeout = null;
        }
        console.log('🪓 TreeChopper stopped');
    }

    private detectHomeFromSigns() {
        // Look for signs near spawn/current position with bot's username
        try {
            const signs = this.findNearbySigns();
            let foundSign = false;

            for (const sign of signs) {
                const text = this.getSignText(sign);
                if (text.toLowerCase().includes(this.bot.username.toLowerCase())) {
                    foundSign = true;
                    // Extract wood type from second line
                    const lines = text.split('\n');
                    if (lines.length > 1) {
                        const woodLine = lines[1].trim().toLowerCase();
                        if (WOOD_LOG_TYPES[woodLine]) {
                            this.config.woodType = woodLine;
                            console.log(`🪓 Detected wood type from sign: ${woodLine}`);
                        }
                    }

                    // Look for a bed in the same chunk to set as home
                    this.homePosition = this.findBedInChunk(sign.position);
                    if (this.homePosition) {
                        console.log(`🪓 Home (bed) detected at ${this.homePosition}`);
                    } else {
                        // Fallback to sign position if no bed
                        this.homePosition = new Vec3(sign.position.x, sign.position.y, sign.position.z);
                        console.log(`🪓 Home (sign fallback) at ${this.homePosition}`);
                    }

                    // Find all chests in the chunk
                    this.findChestsInChunk(sign.position);
                    break;
                }
            }

            if (!foundSign) {
                console.log('🪓 No home sign found. Gathering without home base.');
            }
        } catch (e) {
            console.warn('Could not detect home from signs:', e);
        }
    }

    private findNearbySigns(): any[] {
        const mcData = require('minecraft-data')(this.bot.version);
        const signBlocks: any[] = [];

        const signTypes = Object.values(mcData.blocksByName)
            .filter((b: any) => b.name.includes('sign'))
            .map((b: any) => b.id);

        const pos = this.bot.entity.position;
        for (let x = -16; x <= 16; x++) {
            for (let y = -5; y <= 5; y++) {
                for (let z = -16; z <= 16; z++) {
                    const block = this.bot.blockAt(pos.offset(x, y, z));
                    if (block && signTypes.includes(block.type)) {
                        signBlocks.push(block);
                    }
                }
            }
        }

        return signBlocks;
    }

    private getSignText(signBlock: any): string {
        try {
            // Sign entity has text in signText property
            if (signBlock.signText) return signBlock.signText;
            // Try _properties for newer versions
            const entity = signBlock;
            if (entity.entity?.nbt) {
                const nbt = entity.entity.nbt;
                return [nbt.Text1, nbt.Text2, nbt.Text3, nbt.Text4]
                    .filter(Boolean)
                    .map((t: any) => typeof t === 'string' ? t : JSON.parse(t).text || '')
                    .join('\n');
            }
            return signBlock.getSignText?.() || '';
        } catch {
            return '';
        }
    }

    private findBedInChunk(pos: Vec3): Vec3 | null {
        const mcData = require('minecraft-data')(this.bot.version);
        const bedIds = Object.values(mcData.blocksByName)
            .filter((b: any) => b.name.includes('bed'))
            .map((b: any) => b.id);

        // Search the 16x16 chunk area, full height
        const chunkX = Math.floor(pos.x / 16) * 16;
        const chunkZ = Math.floor(pos.z / 16) * 16;

        for (let x = chunkX; x < chunkX + 16; x++) {
            for (let z = chunkZ; z < chunkZ + 16; z++) {
                // Search reasonable Y heights around the sign
                for (let y = Math.max(0, pos.y - 15); y <= Math.min(255, pos.y + 15); y++) {
                    const block = this.bot.blockAt(new Vec3(x, y, z));
                    if (block && bedIds.includes(block.type)) {
                        return new Vec3(x, y, z);
                    }
                }
            }
        }
        return null;
    }

    private findChestsInChunk(pos: Vec3) {
        const mcData = require('minecraft-data')(this.bot.version);
        const chestId = mcData.blocksByName.chest?.id;
        const trappedChestId = mcData.blocksByName.trapped_chest?.id;
        const barrelId = mcData.blocksByName.barrel?.id;

        const storageIds = [chestId, trappedChestId, barrelId].filter(Boolean);
        if (storageIds.length === 0) return;

        this.chestPositions = [];
        const chunkX = Math.floor(pos.x / 16) * 16;
        const chunkZ = Math.floor(pos.z / 16) * 16;

        for (let x = chunkX; x < chunkX + 16; x++) {
            for (let z = chunkZ; z < chunkZ + 16; z++) {
                for (let y = Math.max(0, pos.y - 15); y <= Math.min(255, pos.y + 15); y++) {
                    const block = this.bot.blockAt(new Vec3(x, y, z));
                    if (block && storageIds.includes(block.type)) {
                        this.chestPositions.push(new Vec3(x, y, z));
                    }
                }
            }
        }
        console.log(`🪓 Found ${this.chestPositions.length} storage blocks in chunk`);
    }

    private async loop() {
        if (!this.active) return;

        try {
            // Check if it's night — return home
            if (this.isNight()) {
                console.log('🌙 Night time, returning home');
                await this.returnHome();
                await this.tryToSleep();
                // Wait a bit then check again
                this.loopTimeout = setTimeout(() => this.loop(), 10000);
                return;
            }

            // Check if inventory is full
            const emptySlots = this.bot.inventory.emptySlotCount();
            if (emptySlots <= 2) {
                console.log('📦 Inventory full, depositing items');
                await this.depositItems();
            }

            // Find and chop a tree
            const tree = await this.findNearestTree();
            if (tree) {
                await this.chopTree(tree);
            } else {
                console.log('🪓 No trees found, waiting...');
            }
        } catch (e) {
            console.error('TreeChopper error:', e);
        }

        // Continue loop
        if (this.active) {
            this.loopTimeout = setTimeout(() => this.loop(), 2000);
        }
    }

    private isNight(): boolean {
        const time = this.bot.time.timeOfDay;
        return time >= 13000 && time <= 23000;
    }

    public async returnHome() {
        if (this.config.nightReturnCommand) {
            this.bot.chat(this.config.nightReturnCommand);
            await this.sleep(3000);
            return;
        }

        if (this.homePosition) {
            try {
                const goal = new goals.GoalNear(this.homePosition.x, this.homePosition.y, this.homePosition.z, 2);
                // @ts-ignore
                await this.bot.pathfinder.goto(goal);
            } catch (e) {
                console.warn('Failed to pathfind home:', e);
            }
        }
    }

    private async tryToSleep() {
        try {
            const mcData = require('minecraft-data')(this.bot.version);
            const bedBlocks = this.bot.findBlocks({
                matching: (block) => block.name.includes('bed'),
                maxDistance: 16,
                count: 1,
            });

            if (bedBlocks.length > 0) {
                const bed = this.bot.blockAt(bedBlocks[0]);
                if (bed) {
                    await this.bot.sleep(bed);
                    console.log('😴 Sleeping in bed');
                }
            }
        } catch (e) {
            // Can't sleep — monsters nearby or not night enough
        }
    }

    private async findNearestTree(): Promise<Vec3 | null> {
        const woodType = this.config.woodType || 'any';
        const logNames = WOOD_LOG_TYPES[woodType] || WOOD_LOG_TYPES.any;

        const mcData = require('minecraft-data')(this.bot.version);
        const logIds = logNames
            .map(name => mcData.blocksByName[name]?.id)
            .filter(Boolean);

        const found = this.bot.findBlocks({
            matching: logIds,
            maxDistance: this.config.searchRadius || 64,
            count: 1,
        });

        return found.length > 0 ? found[0] : null;
    }

    private async chopTree(logPos: Vec3) {
        try {
            // Go near the tree
            const goal = new goals.GoalNear(logPos.x, logPos.y, logPos.z, 2);
            // @ts-ignore
            await this.bot.pathfinder.goto(goal);

            // Equip best tool for tree block
            const targetBlock = this.bot.blockAt(logPos);
            if (targetBlock) {
                try {
                    // @ts-ignore
                    await this.bot.tool.equipForBlock(targetBlock, {});
                } catch (e) {
                    console.warn(`Failed to auto-equip tool for ${targetBlock.name}:`, e);
                }
            }

            // Find all connected logs (vertical column)
            const logs = this.findConnectedLogs(logPos);

            // Chop from bottom up
            for (const pos of logs) {
                if (!this.active) return;
                const block = this.bot.blockAt(pos);
                if (block && block.name.includes('log')) {
                    try {
                        await this.bot.dig(block);
                    } catch (e) {
                        // Block might have changed
                    }
                }
            }

            // Wait a moment for items to drop
            await this.sleep(1000);

            // Collect nearby items by walking to them
            await this.collectNearbyItems();

            console.log('🪓 Tree chopped!');
        } catch (e) {
            console.error('Error chopping tree:', e);
        }
    }

    private findConnectedLogs(startPos: Vec3): Vec3[] {
        const logs: Vec3[] = [startPos];
        // Look up for connected logs
        for (let y = 1; y <= 30; y++) {
            const above = startPos.offset(0, y, 0);
            const block = this.bot.blockAt(above);
            if (block && block.name.includes('log')) {
                logs.push(above);
            } else {
                break;
            }
        }
        // Also look down
        for (let y = -1; y >= -3; y--) {
            const below = startPos.offset(0, y, 0);
            const block = this.bot.blockAt(below);
            if (block && block.name.includes('log')) {
                logs.unshift(below);
            } else {
                break;
            }
        }
        return logs;
    }

    private async collectNearbyItems() {
        // Walk to nearby item drops
        const items = Object.values(this.bot.entities).filter(
            e => e.name === 'item' && e.position.distanceTo(this.bot.entity.position) < 8
        );

        for (const item of items.slice(0, 5)) {
            if (!this.active) return;
            try {
                const goal = new goals.GoalNear(item.position.x, item.position.y, item.position.z, 0);
                // @ts-ignore
                await this.bot.pathfinder.goto(goal);
                await this.sleep(300);
            } catch (e) { /* ignore */ }
        }
    }

    private async depositItems() {
        if (!this.homePosition || this.chestPositions.length === 0) {
            console.log('📦 No home/chests configured, skipping deposit');
            return;
        }

        await this.returnHome();

        const woodItems = this.bot.inventory.items().filter(item =>
            item.name.includes('log') || item.name.includes('planks')
        );

        if (woodItems.length === 0) return;

        // Try each chest
        for (const chestPos of this.chestPositions) {
            const chestBlock = this.bot.blockAt(chestPos);
            if (!chestBlock) continue;

            try {
                const chest = await this.bot.openContainer(chestBlock);
                const remainingItems = this.bot.inventory.items().filter(item =>
                    item.name.includes('log') || item.name.includes('planks') ||
                    item.name.includes('sapling') || item.name.includes('stick') ||
                    item.name.includes('apple')
                );

                for (const item of remainingItems) {
                    try {
                        await chest.deposit(item.type, null, item.count);
                    } catch (e) {
                        // Chest might be full
                        break;
                    }
                }

                chest.close();

                // Check if we deposited everything
                const leftover = this.bot.inventory.items().filter(item =>
                    item.name.includes('log')
                );
                if (leftover.length === 0) {
                    console.log('📦 All wood deposited successfully');
                    return;
                }
            } catch (e) {
                console.warn('Error depositing to chest:', e);
            }
        }

        // If we still have items, dump everything in the first chest
        if (this.chestPositions.length > 0) {
            try {
                const chestBlock = this.bot.blockAt(this.chestPositions[0]);
                if (chestBlock) {
                    const chest = await this.bot.openContainer(chestBlock);
                    for (const item of this.bot.inventory.items()) {
                        // Keep tools and food
                        if (item.name.includes('axe') || item.name.includes('sword') ||
                            item.name.includes('pickaxe') || item.name.includes('food') ||
                            item.name.includes('bread') || item.name.includes('cooked')) continue;
                        try {
                            await chest.deposit(item.type, null, item.count);
                        } catch { break; }
                    }
                    chest.close();
                }
            } catch (e) {
                console.warn('Error dumping items:', e);
            }
        }
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
