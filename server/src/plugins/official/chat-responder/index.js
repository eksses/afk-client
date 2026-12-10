/**
 * Chat Responder - replies to keywords and counts what it hears.
 *
 * Demonstrates the interesting parts of the sandbox: reading chat, replying,
 * a live panel with buttons, and per-bot storage for counters.
 */
let replies = 0;
let seen = 0;
let muted = false;
let recent = [];
let lastReplyAt = 0;
let lastMessage = '';

function settings(ctx) {
  const c = ctx.config();
  return {
    keyword: String(c.keyword || 'afk').toLowerCase().trim(),
    reply: String(c.reply || 'I am away, back soon'),
    cooldownSeconds: Number(c.cooldownSeconds ?? 30),
    countOnly: c.countOnly === true,
    logRecent: c.logRecent !== false
  };
}

function paint(ctx) {
  const s = settings(ctx);
  ctx.setState({
    status: muted ? 'Muted' : 'Listening',
    replies: replies,
    seen: seen
  });

  const nodes = [
    { type: 'row', label: 'Status', value: muted ? 'Muted' : 'Listening', tone: muted ? 'wait' : 'live' },
    { type: 'row', label: 'Keyword', value: s.keyword || 'Any message' },
    { type: 'row', label: 'Mode', value: s.countOnly ? 'Count only' : 'Replies enabled' },
    { type: 'stat', label: 'Replies sent', value: String(replies), hint: 'At most one every ' + s.cooldownSeconds + 's' },
    { type: 'row', label: 'Messages heard', value: String(seen) }
  ];

  if (s.logRecent) {
    nodes.push({
      type: 'list',
      label: 'Recent chat',
      empty: 'Nothing yet. Messages appear here as the bot hears them.',
      items: recent.map(function (line) {
        return { label: line.label, detail: line.detail, value: line.value };
      })
    });
  }

  if (lastMessage) nodes.push({ type: 'text', value: lastMessage });
  ctx.render(nodes);
}

module.exports = {
  onEnable(ctx) {
    muted = false;
    ctx.log('Chat Responder on, keyword "' + (settings(ctx).keyword || 'any') + '"');
    paint(ctx);
  },

  onDisable(ctx) {
    ctx.setState({ status: 'Stopped' });
  },

  onConfigChange(config, ctx) {
    lastMessage = 'Now replying to "' + (config.keyword || 'any message') + '".';
    ctx.log(lastMessage);
    paint(ctx);
  },

  onBotEvent(name, payload, ctx) {
    if (name !== 'chat' || !payload) return;
    const message = String(payload.message || '');
    const sender = String(payload.sender || 'someone');
    const s = settings(ctx);

    seen += 1;

    if (s.logRecent) {
      recent = [{ label: sender, detail: message.slice(0, 60), value: new Date().toISOString().slice(11, 16) }]
        .concat(recent)
        .slice(0, 5);
    }

    const matches = s.keyword ? message.toLowerCase().indexOf(s.keyword) !== -1 : true;
    const cooledDown = Date.now() - lastReplyAt > s.cooldownSeconds * 1000;

    if (matches && !muted && !s.countOnly && cooledDown) {
      replies += 1;
      lastReplyAt = Date.now();
      ctx.bot.chat(sender + ': ' + s.reply);
    }

    paint(ctx);
  },

  onAction(action, payload, ctx) {
    if (action === 'toggle-mute') {
      muted = !muted;
      lastMessage = muted ? 'Paused replies.' : 'Replying again.';
      paint(ctx);
      return;
    }
    if (action === 'send-hello') {
      ctx.bot.chat('Hello from your AFK bot');
      lastMessage = 'Said hello in chat.';
      paint(ctx);
      return;
    }
    if (action === 'clear') {
      replies = 0;
      seen = 0;
      recent = [];
      lastMessage = 'Counters cleared.';
      paint(ctx);
    }
  }
};
