/**
 * AFK Patroller - small human-like movement on a timer.
 *
 * Shows the sandbox timer API: timers are tracked and cleared the moment the
 * plugin is disabled, so nothing keeps running in the background.
 */
let running = true;
let steps = 0;
let lastRun = null;
let inCombat = false;
let timerId = null;
let lastMessage = '';

function settings(ctx) {
  const c = ctx.config();
  return {
    intervalSeconds: Number(c.intervalSeconds ?? 45),
    mode: String(c.mode || 'mixed'),
    stopInCombat: c.stopInCombat !== false
  };
}

function paint(ctx) {
  const s = settings(ctx);
  ctx.setState({ status: running ? 'Moving' : 'Paused', steps: steps });

  ctx.render([
    { type: 'row', label: 'Status', value: running ? 'Moving' : 'Paused', tone: running ? 'live' : 'wait' },
    { type: 'row', label: 'Style', value: s.mode === 'walk' ? 'Short walks' : s.mode === 'look' ? 'Looking around' : 'Look and hop' },
    { type: 'row', label: 'Every', value: s.intervalSeconds + ' seconds' },
    { type: 'row', label: 'Combat', value: inCombat ? 'Staying still' : 'Safe', tone: inCombat ? 'wait' : 'default' },
    { type: 'stat', label: 'Steps taken', value: String(steps), hint: lastRun ? 'Last at ' + lastRun : 'Waiting for the first step' },
    lastMessage ? { type: 'text', value: lastMessage } : { type: 'divider' }
  ]);
}

function step(ctx) {
  const s = settings(ctx);
  if (s.stopInCombat && inCombat) {
    lastRun = 'held, in combat';
    paint(ctx);
    return;
  }
  steps += 1;
  lastRun = new Date().toISOString().slice(11, 19);

  if (s.mode === 'look') {
    ctx.bot.look(Math.round(Math.random() * 360 - 180), Math.round(Math.random() * 40 - 20));
  } else if (s.mode === 'walk') {
    const dirs = ['forward', 'back', 'left', 'right'];
    ctx.bot.walk(dirs[Math.floor(Math.random() * dirs.length)]);
  } else {
    ctx.bot.look(Math.round(Math.random() * 360 - 180), Math.round(Math.random() * 40 - 20));
    ctx.bot.jump();
  }
  paint(ctx);
}

module.exports = {
  onEnable(ctx) {
    running = true;
    const s = settings(ctx);
    ctx.log('Patrolling every ' + s.intervalSeconds + ' seconds');
    timerId = ctx.setInterval(function () {
      step(ctx);
    }, s.intervalSeconds * 1000);
    paint(ctx);
  },

  onDisable(ctx) {
    if (timerId !== null) ctx.clearInterval(timerId);
    timerId = null;
    ctx.setState({ status: 'Paused' });
    ctx.log('Patrolling stopped');
  },

  onConfigChange(config, ctx) {
    // Restart the timer so the new interval takes effect immediately.
    if (timerId !== null) ctx.clearInterval(timerId);
    timerId = ctx.setInterval(function () {
      step(ctx);
    }, Number(config.intervalSeconds ?? 45) * 1000);
    lastMessage = 'Interval is now ' + config.intervalSeconds + ' seconds.';
    paint(ctx);
  },

  onBotEvent(name, payload, ctx) {
    if (name === 'entityHurt') {
      inCombat = Boolean(payload && payload.self);
      paint(ctx);
    }
  },

  onAction(action, payload, ctx) {
    if (action === 'step-now') {
      step(ctx);
      lastMessage = 'Took one step.';
      paint(ctx);
      return;
    }
    if (action === 'toggle') {
      running = !running;
      lastMessage = running ? 'Moving again.' : 'Paused by hand.';
      paint(ctx);
    }
  }
};
