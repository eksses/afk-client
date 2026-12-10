/**
 * Health Guard - keeps a bot fed and warns when something is wrong.
 *
 * Runs entirely inside the sandbox. It can only do what its manifest asks for:
 * read activity, send chat, draw a small panel and save a little state.
 */
let eatCount = 0;
let lastHealth = null;
let armed = true;
let lastEatAt = 0;
let lastMessage = '';

function cfg(ctx) {
  const c = ctx.config();
  return {
    threshold: Number(c.threshold ?? 14),
    cooldownSeconds: Number(c.cooldownSeconds ?? 60),
    announce: c.announce !== false,
    note: String(c.note ?? '')
  };
}

function paint(ctx) {
  const c = cfg(ctx);
  const food = ctx.getState().lastFood;

  ctx.setState({
    status: armed ? 'Watching' : 'Paused',
    eats: eatCount
  });

  ctx.render([
    { type: 'row', label: 'Status', value: armed ? 'Watching' : 'Paused', tone: armed ? 'live' : 'wait' },
    { type: 'row', label: 'Health', value: lastHealth === null ? 'Not seen yet' : String(lastHealth) + ' / 20' },
    { type: 'row', label: 'Food', value: food === undefined || food === null ? 'Not seen yet' : String(food) + ' / 20' },
    { type: 'progress', label: 'Eats this session', value: String(eatCount), max: 20, tone: 'live' },
    { type: 'text', value: 'Eats when food reaches ' + c.threshold + ', at most once every ' + c.cooldownSeconds + 's.', muted: true },
    lastMessage ? { type: 'text', value: lastMessage } : { type: 'divider' }
  ]);
}

module.exports = {
  onEnable(ctx) {
    armed = true;
    ctx.log('Health Guard started, food threshold ' + cfg(ctx).threshold);
    paint(ctx);
  },

  onDisable(ctx) {
    ctx.setState({ status: 'Paused' });
    ctx.log('Health Guard stopped');
  },

  onConfigChange(config, ctx) {
    ctx.log('Threshold is now ' + config.threshold + ', cooldown ' + config.cooldownSeconds + 's');
    paint(ctx);
  },

  onBotEvent(name, payload, ctx) {
    if (name !== 'health' || !payload) return;
    const c = cfg(ctx);
    lastHealth = payload.health;
    const food = payload.food;

    if (food !== null && food !== undefined) {
      ctx.setState({ lastFood: food });
    }

    // Low food: nudge the bot to eat, no faster than the cooldown allows.
    if (armed && food !== null && food !== undefined && food <= c.threshold) {
      if (Date.now() - lastEatAt > c.cooldownSeconds * 1000) {
        eatCount += 1;
        lastEatAt = Date.now();
        lastMessage = 'Asked the bot to eat at food ' + food + '.';
        if (c.announce) {
          ctx.bot.chat(c.note ? c.note + ' eating (food ' + food + ')' : 'Eating to keep the AFK spot safe');
        }
        ctx.log('Food was ' + food + ', asked to eat');
      }
    }

    paint(ctx);
  },

  onAction(action, payload, ctx) {
    if (action === 'eat-now') {
      eatCount += 1;
      lastEatAt = Date.now();
      lastMessage = 'Sent an eat request from the panel.';
      ctx.bot.chat('Eating on request from the console');
      paint(ctx);
      return;
    }
    if (action === 'pause' || action === 'resume') {
      armed = action === 'resume';
      lastMessage = armed ? 'Watching again.' : 'Paused by hand.';
      paint(ctx);
      return;
    }
    if (action === 'reset') {
      eatCount = 0;
      lastMessage = 'Counter reset.';
      paint(ctx);
    }
  }
};
