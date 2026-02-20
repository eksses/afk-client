import { Bot } from 'mineflayer';
import pkg from 'mineflayer-pathfinder';
const { pathfinder, goals } = pkg;
import { Vec3 } from 'vec3';

interface ItemGathererConfig {
    enabled?: boolean;
    targetBlock?: string; // dirt, stone, grass_block, etc.
    homePosition?: { x: number; y: number; z: number };
    searchRadius?: number;
    nightReturnCommand?: string;
}

export class ItemGathererBehavior {
    private bot: Bot;
    private config: ItemGathererConfig;
    private active = false;
    private loopTimeout: NodeJS.Timeout | null = null;
    private homePosition: Vec3 | null = null;
    private chestPositions: Vec3[] = [];

    constructor(bot: Bot, config: ItemGathererConfig = {}) {
        this.bot = bot;
        this.config = {
            targetBlock: config.targetBlock || 'dirt',
            searchRadius: config.searchRadius || 64,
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
        console.log(`⛏️ ItemGatherer started (target: ${this.config.targetBlock})`);
        this.detectHomeFromSigns();
        this.loop();
    }

    stop() {
        this.active = false;
        if (this.loopTimeout) {
            clearTimeout(this.loopTimeout);
            this.loopTimeout = null;
        }
        console.log('⛏️ ItemGatherer stopped');
    }

    setTarget(blockName: string) {
        this.config.targetBlock = blockName;
        console.log(`⛏️ Target changed to: ${blockName}`);
    }

    private detectHomeFromSigns() {
        try {
            const mcData = require('minecraft-data')(this.bot.version);
            const pos = this.bot.entity.position;

            // Look for signs with the bot's name
            const signTypes = Object.values(mcData.blocksByName)
                .filter((b: any) => b.name.includes('sign'))
                .map((b: any) => b.id);

            let foundSign = false;
            for (let x = -16; x <= 16; x++) {
                for (let y = -5; y <= 5; y++) {
                    for (let z = -16; z <= 16; z++) {
                        const block = this.bot.blockAt(pos.offset(x, y, z));
                        if (block && signTypes.includes(block.type)) {
                            const text = this.getSignText(block);
                            if (text.toLowerCase().includes(this.bot.username.toLowerCase())) {
                                foundSign = true;

                                // Find target block from sign line 2
                                const lines = text.split('\n');
                                if (lines.length > 1) {
                                    const targetLine = lines[1].trim().toLowerCase().replace(/ /g, '_');
                                    if (targetLine) {
                                        this.config.targetBlock = targetLine;
                                        console.log(`⛏️ Target block from sign: ${targetLine}`);
                                    }
                                }

                                // Look for a bed in the same chunk to set as home
                                this.homePosition = this.findBedInChunk(block.position);
                                if (this.homePosition) {
                                    console.log(`⛏️ Home (bed) detected at ${this.homePosition}`);
                                } else {
                                    // Fallback to sign position if no bed
                                    this.homePosition = new Vec3(block.position.x, block.position.y, block.position.z);
                                    console.log(`⛏️ Home (sign fallback) at ${this.homePosition}`);
                                }

                                this.findChestsInChunk(block.position);
                                return;
                            }
                        }
                    }
                }
            }

            if (!foundSign) {
                console.log('⛏️ No home sign found. Gathering without home base.');
            }
        } catch (e) {
            console.warn('Could not detect home from signs:', e);
        }
    }

    private getSignText(signBlock: any): string {
        try {
            if (signBlock.signText) return signBlock.signText;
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
        console.log(`⛏️ Found ${this.chestPositions.length} storage blocks in chunk`);
    }

    private async loop() {
        if (!this.active) return;

        try {
            // Night check — return home
            if (this.isNight()) {
                console.log('🌙 Night time, returning home');
                await this.returnHome();
                this.loopTimeout = setTimeout(() => this.loop(), 10000);
                return;
            }

            // Inventory full — deposit
            const emptySlots = this.bot.inventory.emptySlotCount();
            if (emptySlots <= 2) {
                console.log('📦 Inventory full, depositing items');
                await this.depositItems();
            }

            // Find and mine target block
            const targetPos = await this.findTargetBlock();
            if (targetPos) {
                await this.mineBlock(targetPos);
            } else {
                console.log(`⛏️ No ${this.config.targetBlock} found nearby`);
            }
        } catch (e) {
            console.error('ItemGatherer error:', e);
        }

        if (this.active) {
            this.loopTimeout = setTimeout(() => this.loop(), 1500);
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

    private async findTargetBlock(): Promise<Vec3 | null> {
        const mcData = require('minecraft-data')(this.bot.version);
        const targetName = this.config.targetBlock || 'dirt';
        const blockData = mcData.blocksByName[targetName];
        if (!blockData) {
            console.warn(`⛏️ Unknown block type: ${targetName}`);
            return null;
        }

        const found = this.bot.findBlocks({
            matching: blockData.id,
            maxDistance: this.config.searchRadius || 64,
            count: 1,
        });

        return found.length > 0 ? found[0] : null;
    }

    private async mineBlock(pos: Vec3) {
        try {
            // Navigate close to block
            const goal = new goals.GoalNear(pos.x, pos.y, pos.z, 2);
            // @ts-ignore
            await this.bot.pathfinder.goto(goal);

            // Equip best tool for block
            const block = this.bot.blockAt(pos);
            if (block) {
                try {
                    // @ts-ignore
                    await this.bot.tool.equipForBlock(block, {});
                } catch (e) {
                    console.warn('Equip tool error:', e);
                }

                if (block.name === this.config.targetBlock) {
                    await this.bot.dig(block);
                    // Wait for item drops
                    await this.sleep(500);
                }
            }
        } catch (e) {
            console.error('Error mining block:', e);
        }
    }

    private async depositItems() {
        if (!this.homePosition || this.chestPositions.length === 0) return;

        await this.returnHome();

        for (const chestPos of this.chestPositions) {
            const chestBlock = this.bot.blockAt(chestPos);
            if (!chestBlock) continue;

            try {
                const chest = await this.bot.openContainer(chestBlock);

                // Deposit gathered items (keep tools and food)
                const items = this.bot.inventory.items().filter(item => {
                    const keep = item.name.includes('axe') || item.name.includes('sword') ||
                        item.name.includes('pickaxe') || item.name.includes('shovel') ||
                        item.name.includes('hoe') || item.name.includes('bread') ||
                        item.name.includes('cooked') || item.name.includes('golden_apple');
                    return !keep;
                });

                for (const item of items) {
                    try {
                        await chest.deposit(item.type, null, item.count);
                    } catch { break; } // chest full
                }

                chest.close();

                const remaining = this.bot.inventory.items().filter(item =>
                    item.name === this.config.targetBlock
                );
                if (remaining.length === 0) {
                    console.log('📦 All items deposited');
                    return;
                }
            } catch (e) {
                console.warn('Error depositing:', e);
            }
        }
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
