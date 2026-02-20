import mineflayer, { Bot } from 'mineflayer';
import { Server as SocketIOServer } from 'socket.io';
import { SocksClient } from 'socks';
import { mineflayer as mineflayerViewer } from 'prismarine-viewer';
// @ts-ignore
import inventoryViewer from 'mineflayer-web-inventory';
// @ts-ignore
import toolPlugin from 'mineflayer-tool';
import prisma from '../lib/prisma.js';
import { UserBots, UserChatMessages } from '../lib/UserDatabase.js';
import { AutoEatBehavior } from '../behaviors/AutoEat.js';
import { CombatBehavior } from '../behaviors/Combat.js';
import { NavigatorBehavior } from '../behaviors/Navigator.js';
import { TreeChopperBehavior } from '../behaviors/TreeChopper.js';
import { ItemGathererBehavior } from '../behaviors/ItemGatherer.js';
import { AutoClickerBehavior } from '../behaviors/AutoClicker.js';
import net from 'net';

export interface BotInstance {
    id: string;
    userId: string; // Track which user owns this bot
    bot: Bot;
    config: any;
    viewerPort?: number;
    inventoryPort?: number;
    seenPlayers: Set<string>;
    behaviors: {
        autoEat?: AutoEatBehavior;
        combat?: CombatBehavior;
        navigator?: NavigatorBehavior;
        treeChopper?: TreeChopperBehavior;
        itemGatherer?: ItemGathererBehavior;
        autoClicker?: AutoClickerBehavior;
    };
}

export class BotManager {
    private bots: Map<string, BotInstance> = new Map();
    private io: SocketIOServer;
    private nextViewerPort = 3200;
    private nextInventoryPort = 4000;

    constructor(io: SocketIOServer) {
        this.io = io;
    }

    getBot(id: string): BotInstance | undefined {
        return this.bots.get(id);
    }

    getAllBots(): Map<string, BotInstance> {
        return this.bots;
    }

    async startBot(botId: string, userId: string): Promise<BotInstance> {
        if (this.bots.has(botId)) {
            throw new Error('Bot is already running');
        }

        // Read bot data from per-user DB
        const botData = UserBots.findById(userId, botId);
        if (!botData) throw new Error('Bot not found');

        // Update status in per-user DB
        UserBots.updateStatus(userId, botId, 'starting');
        this.io.emit(`bot:status:${botId}`, { status: 'starting' });

        const botConfig: any = {
            host: botData.serverHost,
            port: botData.serverPort,
            username: botData.username,
            version: botData.version || '1.20.4',
            auth: botData.authType === 'microsoft' ? 'microsoft' : 'offline',
            hideErrors: false,
        };

        // Proxy support (proxies still in main DB)
        if (botData.proxyId) {
            try {
                const proxy = await prisma.proxy.findUnique({ where: { id: botData.proxyId } });
                if (proxy && proxy.type === 'socks5') {
                    botConfig.connect = (client: any) => {
                        SocksClient.createConnection({
                            proxy: {
                                host: proxy.host,
                                port: proxy.port,
                                type: 5,
                                userId: proxy.username || undefined,
                                password: proxy.password || undefined,
                            },
                            command: 'connect',
                            destination: {
                                host: botData.serverHost,
                                port: botData.serverPort,
                            },
                        }).then((info) => {
                            client.setSocket(info.socket);
                            client.emit('connect');
                        }).catch((err) => {
                            console.error(`Proxy connection failed for bot ${botId}:`, err);
                        });
                    };
                }
            } catch (e) {
                console.warn(`Failed to load proxy for bot ${botId}:`, e);
            }
        }

        const bot = mineflayer.createBot(botConfig);
        const parsedConfig = JSON.parse(botData.config || '{}');

        const instance: BotInstance = {
            id: botId,
            userId,
            bot,
            config: parsedConfig,
            seenPlayers: new Set(),
            behaviors: {},
        };

        this.setupBotEvents(instance);
        this.bots.set(botId, instance);

        return instance;
    }

    private setupBotEvents(instance: BotInstance) {
        const { bot, id, userId } = instance;

        bot.once('spawn', () => {
            console.log(`✅ Bot ${id} spawned`);
            UserBots.updateStatus(userId, id, 'running');
            this.io.emit(`bot:status:${id}`, { status: 'running' });

            // Global socket notification
            this.io.emit('bot:notification', { type: 'success', title: 'Bot Spawned', message: `${bot.username} has joined the game.` });

            // Initialize seen players with current players on spawn
            Object.keys(bot.players).forEach(p => instance.seenPlayers.add(p));

            // Initialize behaviors
            this.initBehaviors(instance);

            // Execute offline AuthMe login if configured
            if (bot.version !== 'microsoft' && instance.config?.authMePassword) {
                setTimeout(() => {
                    const pwd = instance.config.authMePassword;
                    bot.chat(`/register ${pwd} ${pwd}`);
                    setTimeout(() => {
                        bot.chat(`/login ${pwd}`);
                    }, 500);
                }, 1000);
            }

            // Start Viewer
            instance.viewerPort = this.nextViewerPort++;
            try {
                mineflayerViewer(bot, { port: instance.viewerPort, firstPerson: true });
                console.log(`📺 Viewer running on port ${instance.viewerPort}`);
            } catch (e) {
                console.error(`Failed to start viewer on port ${instance.viewerPort}:`, e);
            }

            // Start Web Inventory
            instance.inventoryPort = this.nextInventoryPort++;
            try {
                inventoryViewer(bot, { port: instance.inventoryPort, startOnLoad: true });
                console.log(`📦 Web Inventory running on port ${instance.inventoryPort}`);
            } catch (e) {
                console.error(`Failed to start web inventory on port ${instance.inventoryPort}:`, e);
            }

            // Start status broadcasting
            this.startStatusBroadcast(instance);
        });

        bot.on('message', (jsonMsg, position) => {
            // position: "system", "game", "hotbar", or undefined (1.19+ PlayerChat)
            if (position === 'game' || position === 'system' || position === 'chat' || position === undefined) {
                const htmlStr = jsonMsg.toHTML();
                const textStr = jsonMsg.toString();
                // Send rich HTML message to client
                const chatData = { sender: '', message: htmlStr, type: 'chat', timestamp: Date.now() };
                this.io.emit(`bot:chat:${id}`, chatData);

                // Save plain text to DB
                try {
                    UserChatMessages.create(userId, { botId: id, sender: 'Server', message: textStr, type: 'chat' });
                } catch (e) { /* ignore */ }
            }
        });

        bot.on('playerJoined', async (player) => {
            if (!player || !player.username) return;
            if (instance.seenPlayers.has(player.username)) return;
            instance.seenPlayers.add(player.username);

            const { discordWebhookUrl, discordFriendsList, allowedCommanders } = instance.config;

            if (discordWebhookUrl) {
                const friends = (discordFriendsList || '').split(',').map((s: string) => s.trim().toLowerCase());
                const commanders = (allowedCommanders || '').split(',').map((s: string) => s.trim().toLowerCase());

                const lowerName = player.username.toLowerCase();
                if (!friends.includes(lowerName) && !commanders.includes(lowerName)) {
                    // Send Webhook for unknown player
                    try {
                        await fetch(discordWebhookUrl, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                content: `⚠️ **Unknown Player Alert**\nPlayer \`${player.username}\` joined near bot \`${bot.username}\`.`
                            })
                        });
                        this.io.emit('bot:notification', { type: 'warning', title: 'Security Alert', message: `Unknown player ${player.username} joined near ${bot.username}` });
                    } catch (e) {
                        console.error(`Failed to send Discord webhook for bot ${id}:`, e);
                    }
                }
            }
        });

        bot.on('whisper', async (username, message) => {
            // Notice: We don't emit to bot:chat here anymore because bot.on('message') 
            // naturally catches whispers and styles them beautifully in pink natively.

            // Handle commands
            const msg = message.toLowerCase().trim();
            const { allowedCommanders } = instance.config;

            let isAllowed = false;
            if (allowedCommanders) {
                const commanders = allowedCommanders.split(',').map((s: string) => s.trim().toLowerCase());
                if (commanders.includes(username.toLowerCase())) {
                    isAllowed = true;
                }
            } else {
                // If no array configured, anyone can command the bot
                isAllowed = true;
            }

            if (!isAllowed && (msg.startsWith('goto ') || msg.startsWith('follow ') || msg === 'home')) {
                bot.whisper(username, 'You do not have permission to command this bot.');
                return;
            }

            if (msg.startsWith('goto ')) {
                const parts = msg.split(' ');
                if (parts.length >= 4) {
                    const x = parseInt(parts[1]);
                    const y = parseInt(parts[2]);
                    const z = parseInt(parts[3]);
                    if (!isNaN(x) && !isNaN(y) && !isNaN(z) && instance.behaviors.navigator) {
                        try {
                            bot.whisper(username, `Going to ${x}, ${y}, ${z}`);
                            await instance.behaviors.navigator.goto(x, y, z);
                        } catch (e: any) {
                            bot.whisper(username, `Nav error: ${e.message}`);
                        }
                    }
                }
            } else if (msg.startsWith('follow ')) {
                const target = msg.split(' ')[1];
                if (target && instance.behaviors.navigator) {
                    try {
                        bot.whisper(username, `Following ${target}`);
                        await instance.behaviors.navigator.followPlayer(target);
                    } catch (e: any) {
                        bot.whisper(username, `Follow error: ${e.message}`);
                    }
                }
            } else if (msg === 'home') {
                if (instance.behaviors.treeChopper?.['active'] || instance.behaviors.itemGatherer?.['active']) {
                    bot.whisper(username, 'Returning home...');
                    // Night return method handles the home pathfinding
                    if (instance.behaviors.treeChopper) (instance.behaviors.treeChopper as any).returnHome();
                    if (instance.behaviors.itemGatherer) (instance.behaviors.itemGatherer as any).returnHome();
                } else {
                    bot.whisper(username, 'Home feature only available when Gathering behaviors are active.');
                }
            }
        });

        bot.on('death', () => {
            this.io.emit(`bot:status:${id}`, { status: 'running', health: 0 });
            this.io.emit('bot:notification', { type: 'error', title: 'Bot Died', message: `${bot.username} has died.` });
        });

        bot.on('kicked', async (reason) => {
            console.log(`❌ Bot ${id} kicked: ${reason}`);
            await this.handleBotStop(id, userId, 'error');
        });

        bot.on('error', async (err) => {
            console.error(`❌ Bot ${id} error:`, err.message);
            await this.handleBotStop(id, userId, 'error');
        });

        bot.on('end', async (reason) => {
            console.log(`🔴 Bot ${id} disconnected: ${reason}`);
            await this.handleBotStop(id, userId, 'stopped');
        });

        bot.on('death', () => {
            this.io.emit(`bot:event:${id}`, { event: 'death', message: 'Bot died!' });
            // Auto respawn
            setTimeout(() => {
                try {
                    bot.chat('/respawn');
                } catch (e) { /* ignore */ }
            }, 1000);
        });
    }

    private initBehaviors(instance: BotInstance) {
        const { bot, config } = instance;

        // Auto-eat (always enabled)
        try {
            instance.behaviors.autoEat = new AutoEatBehavior(bot, config.autoEat || {});
        } catch (e) {
            console.error('Failed to init AutoEat:', e);
        }

        // Pathfinder / Navigator (always available)
        try {
            instance.behaviors.navigator = new NavigatorBehavior(bot);
        } catch (e) {
            console.error('Failed to init Navigator:', e);
        }

        // Combat (if enabled)
        if (config.combat?.enabled) {
            try {
                instance.behaviors.combat = new CombatBehavior(bot, config.combat);
            } catch (e) {
                console.error('Failed to init Combat:', e);
            }
        }

        // Tree Chopper (if enabled)
        if (config.treeChopper?.enabled) {
            try {
                instance.behaviors.treeChopper = new TreeChopperBehavior(bot, config.treeChopper);
            } catch (e) {
                console.error('Failed to init TreeChopper:', e);
            }
        }

        // Item Gatherer (if enabled)
        if (config.itemGatherer?.enabled) {
            try {
                instance.behaviors.itemGatherer = new ItemGathererBehavior(bot, config.itemGatherer);
            } catch (e) {
                console.error('Failed to init ItemGatherer:', e);
            }
        }

        // Auto Clicker (if enabled)
        if (config.autoClicker?.enabled) {
            try {
                instance.behaviors.autoClicker = new AutoClickerBehavior(bot, config.autoClicker);
            } catch (e) {
                console.error('Failed to init AutoClicker:', e);
            }
        }
    }

    private startStatusBroadcast(instance: BotInstance) {
        const { bot, id } = instance;

        let ticks = 0;
        const interval = setInterval(() => {
            if (!this.bots.has(id)) {
                clearInterval(interval);
                return;
            }

            try {
                ticks++;
                if (ticks % 10 === 0 && bot.entity) { // Log to console roughly every 10 seconds
                    console.log(`[Bot ${id}] Health: ♥ ${Math.round(bot.health)}/20 | Food: 🍖 ${Math.round(bot.food)}/20 | Pos: ${Math.floor(bot.entity.position.x)}, ${Math.floor(bot.entity.position.y)}, ${Math.floor(bot.entity.position.z)}`);
                }

                const status = {
                    health: bot.health,
                    food: bot.food,
                    saturation: bot.foodSaturation,
                    level: bot.experience?.level || 0,
                    position: bot.entity?.position ? {
                        x: Math.floor(bot.entity.position.x),
                        y: Math.floor(bot.entity.position.y),
                        z: Math.floor(bot.entity.position.z),
                    } : null,
                    gameMode: bot.game?.gameMode,
                    dimension: bot.game?.dimension,
                    time: bot.time?.timeOfDay,
                    players: Object.keys(bot.players || {}).length,
                };

                this.io.emit(`bot:status:${id}`, status);

                // Inventory
                const inventory = bot.inventory?.slots?.map((item, index) => {
                    if (!item) return null;
                    return {
                        slot: index,
                        name: item.name,
                        displayName: item.displayName,
                        count: item.count,
                        durability: item.durabilityUsed || 0,
                    };
                }).filter(Boolean);

                this.io.emit(`bot:inventory:${id}`, inventory);
            } catch (e) { /* bot might be disconnected */ }
        }, 1000);
    }

    async stopBot(botId: string): Promise<void> {
        const instance = this.bots.get(botId);
        if (!instance) throw new Error('Bot is not running');

        // Stop behaviors
        instance.behaviors.treeChopper?.stop();
        instance.behaviors.itemGatherer?.stop();
        instance.behaviors.combat?.stop();
        instance.behaviors.autoClicker?.stop();

        try {
            instance.bot.quit();
        } catch (e) { /* ignore */ }

        await this.handleBotStop(botId, instance.userId, 'stopped');
    }

    private async handleBotStop(botId: string, userId: string, status: string) {
        this.bots.delete(botId);
        try {
            UserBots.updateStatus(userId, botId, status);
        } catch (e) { /* ignore */ }
        this.io.emit(`bot:status:${botId}`, { status });
    }

    async sendChat(botId: string, message: string) {
        const instance = this.bots.get(botId);
        if (!instance) throw new Error('Bot is not running');
        instance.bot.chat(message);

        // Instantly echo the user's sent message to their UI
        const echoData = { sender: 'You', message: `> ${message}`, type: 'self', timestamp: Date.now() };
        this.io.emit(`bot:chat:${botId}`, echoData);
    }

    async gotoPosition(botId: string, x: number, y: number, z: number) {
        const instance = this.bots.get(botId);
        if (!instance || !instance.behaviors.navigator) throw new Error('Bot is not running or navigator not available');
        await instance.behaviors.navigator.goto(x, y, z);
    }

    async toggleBehavior(botId: string, userId: string, behavior: string, enabled: boolean, config?: any) {
        const instance = this.bots.get(botId);
        if (!instance) throw new Error('Bot is not running');

        switch (behavior) {
            case 'combat':
                if (enabled && !instance.behaviors.combat) {
                    instance.behaviors.combat = new CombatBehavior(instance.bot, config || {});
                    instance.behaviors.combat.start();
                } else if (!enabled && instance.behaviors.combat) {
                    instance.behaviors.combat.stop();
                    instance.behaviors.combat = undefined;
                }
                break;

            case 'treeChopper':
                if (enabled && !instance.behaviors.treeChopper) {
                    instance.behaviors.treeChopper = new TreeChopperBehavior(instance.bot, config || {});
                    instance.behaviors.treeChopper.start();
                } else if (!enabled && instance.behaviors.treeChopper) {
                    instance.behaviors.treeChopper.stop();
                    instance.behaviors.treeChopper = undefined;
                }
                break;

            case 'itemGatherer':
                if (enabled && !instance.behaviors.itemGatherer) {
                    instance.behaviors.itemGatherer = new ItemGathererBehavior(instance.bot, config || {});
                    instance.behaviors.itemGatherer.start();
                } else if (!enabled && instance.behaviors.itemGatherer) {
                    instance.behaviors.itemGatherer.stop();
                    instance.behaviors.itemGatherer = undefined;
                }
                break;

            case 'autoClicker':
                if (enabled && !instance.behaviors.autoClicker) {
                    instance.behaviors.autoClicker = new AutoClickerBehavior(instance.bot, config || {});
                    instance.behaviors.autoClicker.start();
                } else if (!enabled && instance.behaviors.autoClicker) {
                    instance.behaviors.autoClicker.stop();
                    instance.behaviors.autoClicker = undefined;
                }
                break;
        }

        // Persist config to per-user DB
        const botData = UserBots.findByIdAnyUser(userId, botId);
        if (botData) {
            const currentConfig = JSON.parse(botData.config || '{}');
            currentConfig[behavior] = { enabled, ...config };
            UserBots.update(userId, botId, { config: JSON.stringify(currentConfig) });
        }
    }

    getViewerUrl(botId: string): string | null {
        const instance = this.bots.get(botId);
        if (!instance || !instance.viewerPort) return null;
        return `http://localhost:${instance.viewerPort}`;
    }

    getStatus(botId: string) {
        const instance = this.bots.get(botId);
        if (!instance) return { status: 'stopped' };

        const bot = instance.bot;
        return {
            status: 'running',
            health: bot.health,
            food: bot.food,
            position: bot.entity?.position,
            gameMode: bot.game?.gameMode,
            viewerPort: instance.viewerPort,
            inventoryPort: instance.inventoryPort,
            behaviors: {
                autoEat: !!instance.behaviors.autoEat,
                combat: !!instance.behaviors.combat,
                treeChopper: !!instance.behaviors.treeChopper,
                itemGatherer: !!instance.behaviors.itemGatherer,
                autoClicker: !!instance.behaviors.autoClicker,
                navigator: !!instance.behaviors.navigator,
            },
        };
    }
}
