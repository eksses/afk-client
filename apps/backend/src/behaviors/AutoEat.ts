import { Bot } from 'mineflayer';

export class AutoEatBehavior {
    private bot: Bot;
    private config: {
        priority?: string;
        startAt?: number;
        bannedFood?: string[];
    };

    constructor(bot: Bot, config: any = {}) {
        this.bot = bot;
        this.config = {
            priority: config.priority || 'foodPoints',
            startAt: config.startAt || 14,
            bannedFood: config.bannedFood || [],
        };

        this.init();
    }

    private init() {
        try {
            // Use the auto-eat plugin
            const autoEat = require('mineflayer-auto-eat').plugin;
            this.bot.loadPlugin(autoEat);

            this.bot.once('spawn', () => {
                // @ts-ignore - plugin adds this
                if (this.bot.autoEat) {
                    // @ts-ignore
                    this.bot.autoEat.options = {
                        priority: this.config.priority,
                        startAt: this.config.startAt,
                        bannedFood: this.config.bannedFood,
                    };
                    // @ts-ignore
                    this.bot.autoEat.enable();
                    console.log('🍖 AutoEat enabled');
                }
            });
        } catch (e) {
            console.warn('AutoEat plugin not available, using manual eating');
            this.setupManualEating();
        }
    }

    private setupManualEating() {
        const checkAndEat = async () => {
            if (this.bot.food < (this.config.startAt || 14)) {
                const foodItems = this.bot.inventory.items().filter(item => {
                    const edible = [
                        'bread', 'cooked_beef', 'cooked_porkchop', 'cooked_chicken',
                        'cooked_mutton', 'cooked_salmon', 'cooked_cod', 'golden_apple',
                        'golden_carrot', 'baked_potato', 'cooked_rabbit', 'mushroom_stew',
                        'beetroot_soup', 'pumpkin_pie', 'cake', 'cookie', 'melon_slice',
                        'sweet_berries', 'apple', 'carrot', 'potato',
                    ];
                    return edible.includes(item.name);
                });

                if (foodItems.length > 0) {
                    try {
                        await this.bot.equip(foodItems[0], 'hand');
                        await this.bot.consume();
                        console.log(`🍖 Ate ${foodItems[0].name}`);
                    } catch (e) {
                        // Eating interrupted
                    }
                }
            }
        };

        // Check every 3 seconds
        setInterval(checkAndEat, 3000);
    }
}
