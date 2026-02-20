import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useSocket } from '../context/SocketContext';
import {
    ArrowLeft, Heart, Utensils, MapPin, Compass, Play, Square,
    MessageSquare, Package, Eye, Swords, TreePine, Pickaxe, Send, Navigation, Crosshair
} from 'lucide-react';

export default function BotDetail() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { socket } = useSocket();
    const [bot, setBot] = useState(null);
    const [tab, setTab] = useState('overview');
    const [status, setStatus] = useState({});
    const [inventory, setInventory] = useState([]);
    const [messages, setMessages] = useState([]);
    const [chatInput, setChatInput] = useState('');
    const [gotoInput, setGotoInput] = useState({ x: '', y: '', z: '' });
    const [followInput, setFollowInput] = useState('');

    // Security Config
    const [webhookUrl, setWebhookUrl] = useState('');
    const [friends, setFriends] = useState('');
    const [commanders, setCommanders] = useState('');

    const chatRef = useRef(null);

    useEffect(() => {
        api.getBot(id).then(data => {
            setBot(data);
            setStatus(data.liveStatus || {});
            setMessages(data.chatMessages?.reverse() || []);

            // Load existing config
            const cfg = typeof data.config === 'string' ? JSON.parse(data.config) : (data.config || {});
            setWebhookUrl(cfg.discordWebhookUrl || '');
            setFriends(cfg.discordFriendsList || '');
            setCommanders(cfg.allowedCommanders || '');
        }).catch(() => navigate('/'));
    }, [id]);

    // Socket listeners
    useEffect(() => {
        if (!socket || !id) return;

        socket.emit('bot:subscribe', id);

        socket.on(`bot:status:${id}`, (s) => setStatus(prev => ({ ...prev, ...s })));
        socket.on(`bot:inventory:${id}`, (inv) => setInventory(inv || []));
        socket.on(`bot:chat:${id}`, (msg) => {
            setMessages(prev => [...prev.slice(-200), msg]);
        });

        return () => {
            socket.emit('bot:unsubscribe', id);
            socket.off(`bot:status:${id}`);
            socket.off(`bot:inventory:${id}`);
            socket.off(`bot:chat:${id}`);
        };
    }, [socket, id]);

    // Auto-scroll chat
    useEffect(() => {
        if (chatRef.current) {
            chatRef.current.scrollTop = chatRef.current.scrollHeight;
        }
    }, [messages]);

    const handleChat = async (e) => {
        e.preventDefault();
        if (!chatInput.trim()) return;
        try {
            await api.sendChat(id, chatInput);
            setChatInput('');
        } catch (err) { alert(err.message); }
    };

    const handleGoto = async (e) => {
        e.preventDefault();
        try {
            await api.goto(id, parseInt(gotoInput.x), parseInt(gotoInput.y), parseInt(gotoInput.z));
            setGotoInput({ x: '', y: '', z: '' });
        } catch (err) { alert(err.message); }
    };

    const handleFollow = async (e) => {
        e.preventDefault();
        if (!followInput.trim()) return;
        try {
            await api.follow(id, followInput.trim());
            setFollowInput('');
        } catch (err) { alert(err.message); }
    };

    const handleStart = async () => {
        try { await api.startBot(id); } catch (err) { alert(err.message); }
    };

    const handleStop = async () => {
        try { await api.stopBot(id); } catch (err) { alert(err.message); }
    };

    const handleBehavior = async (behavior, enabled, config = {}) => {
        try { await api.toggleBehavior(id, behavior, enabled, config); } catch (err) { alert(err.message); }
    };

    const handleSaveSecurity = async (e) => {
        e.preventDefault();
        try {
            const currentCfg = typeof bot.config === 'string' ? JSON.parse(bot.config) : (bot.config || {});
            const updated = {
                ...currentCfg,
                discordWebhookUrl: webhookUrl,
                discordFriendsList: friends,
                allowedCommanders: commanders
            };
            await api.updateBot(id, { config: updated });
            setBot({ ...bot, config: updated });
            alert('Security settings saved!');
        } catch (err) {
            alert(err.message);
        }
    };

    if (!bot) {
        return <div className="page-body" style={{ display: 'flex', justifyContent: 'center', paddingTop: 80 }}><div className="spinner" /></div>;
    }

    const isRunning = status.status === 'running';

    return (
        <>
            <div className="page-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <button className="btn btn-icon btn-ghost" onClick={() => navigate('/')}>
                        <ArrowLeft size={18} />
                    </button>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <h2>{bot.name}</h2>
                            <span className={`badge badge-${status.status || bot.status}`}>
                                <span className="badge-dot" />
                                {status.status || bot.status}
                            </span>
                        </div>
                        <p>{bot.serverHost}:{bot.serverPort} · {bot.username}</p>
                    </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                    {!isRunning ? (
                        <button className="btn btn-success" onClick={handleStart}><Play size={14} /> Start</button>
                    ) : (
                        <button className="btn btn-danger" onClick={handleStop}><Square size={14} /> Stop</button>
                    )}
                </div>
            </div>

            <div className="page-body">
                {/* Tabs */}
                <div className="tabs">
                    {[
                        { id: 'overview', label: 'Overview', icon: <Compass size={14} /> },
                        { id: 'viewer', label: 'Live Viewer', icon: <Eye size={14} /> },
                        { id: 'inventory', label: 'Inventory', icon: <Package size={14} /> },
                        { id: 'chat', label: 'Chat', icon: <MessageSquare size={14} /> },
                        { id: 'behaviors', label: 'Behaviors', icon: <Swords size={14} /> },
                        { id: 'navigation', label: 'Navigation', icon: <Navigation size={14} /> },
                    ].map(t => (
                        <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
                            {t.icon} {t.label}
                        </button>
                    ))}
                </div>

                {/* Tab content */}
                {tab === 'overview' && (
                    <div>
                        <div className="grid-3" style={{ marginBottom: 20 }}>
                            <div className="card">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                                    <Heart size={16} style={{ color: 'var(--accent-red)' }} /> <span style={{ fontWeight: 600 }}>Health</span>
                                </div>
                                <div style={{ fontSize: 28, fontWeight: 800 }}>{status.health !== undefined ? Math.round(status.health) : '—'}<span style={{ fontSize: 14, color: 'var(--text-muted)' }}>/20</span></div>
                                <div className="stat-bar" style={{ marginTop: 8 }}>
                                    <div className="stat-bar-fill stat-bar-health" style={{ width: `${((status.health || 0) / 20) * 100}%` }} />
                                </div>
                            </div>

                            <div className="card">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                                    <Utensils size={16} style={{ color: 'var(--accent-green)' }} /> <span style={{ fontWeight: 600 }}>Food</span>
                                </div>
                                <div style={{ fontSize: 28, fontWeight: 800 }}>{status.food !== undefined ? Math.round(status.food) : '—'}<span style={{ fontSize: 14, color: 'var(--text-muted)' }}>/20</span></div>
                                <div className="stat-bar" style={{ marginTop: 8 }}>
                                    <div className="stat-bar-fill stat-bar-food" style={{ width: `${((status.food || 0) / 20) * 100}%` }} />
                                </div>
                            </div>

                            <div className="card">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                                    <MapPin size={16} style={{ color: 'var(--accent-cyan)' }} /> <span style={{ fontWeight: 600 }}>Position</span>
                                </div>
                                {status.position ? (
                                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>
                                        <div>X: <strong>{status.position.x}</strong></div>
                                        <div>Y: <strong>{status.position.y}</strong></div>
                                        <div>Z: <strong>{status.position.z}</strong></div>
                                    </div>
                                ) : (
                                    <div style={{ color: 'var(--text-muted)' }}>Not connected</div>
                                )}
                            </div>
                        </div>

                        <div className="grid-2">
                            <div className="card">
                                <div className="card-title" style={{ marginBottom: 12 }}>Game Info</div>
                                <table style={{ width: '100%' }}>
                                    <tbody>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Game Mode</td><td style={{ padding: '4px 0' }}>{status.gameMode || '—'}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Dimension</td><td style={{ padding: '4px 0' }}>{status.dimension || '—'}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Level</td><td style={{ padding: '4px 0' }}>{status.level || 0}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Players Online</td><td style={{ padding: '4px 0' }}>{status.players || 0}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Time of Day</td><td style={{ padding: '4px 0' }}>{status.time || '—'}</td></tr>
                                    </tbody>
                                </table>
                            </div>

                            <div className="card">
                                <div className="card-title" style={{ marginBottom: 12 }}>Bot Config</div>
                                <table style={{ width: '100%' }}>
                                    <tbody>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Server</td><td style={{ padding: '4px 0', fontFamily: 'var(--font-mono)', fontSize: 12 }}>{bot.serverHost}:{bot.serverPort}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Username</td><td style={{ padding: '4px 0' }}>{bot.username}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Version</td><td style={{ padding: '4px 0' }}>{bot.version}</td></tr>
                                        <tr><td style={{ color: 'var(--text-muted)', padding: '4px 0' }}>Auth</td><td style={{ padding: '4px 0' }}><span className="badge badge-stopped">{bot.authType}</span></td></tr>
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="card" style={{ marginTop: 20 }}>
                            <div className="card-title" style={{ marginBottom: 12 }}>Security & Alerts</div>
                            <form onSubmit={handleSaveSecurity}>
                                <div className="input-group" style={{ marginBottom: 12 }}>
                                    <label>Discord Webhook URL</label>
                                    <input className="input" type="url" placeholder="https://discord.com/api/webhooks/..."
                                        value={webhookUrl} onChange={e => setWebhookUrl(e.target.value)} />
                                    <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                                        Receive alerts when unknown players join near the bot.
                                    </p>
                                </div>
                                <div className="grid-2">
                                    <div className="input-group">
                                        <label>Friends List</label>
                                        <input className="input" type="text" placeholder="Username1, Username2..."
                                            value={friends} onChange={e => setFriends(e.target.value)} />
                                        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                                            Comma-separated. Alerts won't trigger for these players.
                                        </p>
                                    </div>
                                    <div className="input-group">
                                        <label>Allowed Commanders</label>
                                        <input className="input" type="text" placeholder="Username1, Username2..."
                                            value={commanders} onChange={e => setCommanders(e.target.value)} />
                                        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                                            Comma-separated. Only these players can use whisper commands. (If empty, anyone can).
                                        </p>
                                    </div>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
                                    <button type="submit" className="btn btn-primary">Save Security Config</button>
                                </div>
                            </form>
                        </div>
                    </div>
                )}

                {tab === 'viewer' && (
                    <div className="card" style={{ padding: 0, overflow: 'hidden', height: '600px' }}>
                        {isRunning && status.viewerPort ? (
                            <iframe
                                src={`http://localhost:${status.viewerPort}`}
                                style={{ width: '100%', height: '100%', border: 'none' }}
                                title="Live Viewer"
                            />
                        ) : (
                            <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 40, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                {isRunning ? 'Live viewer starting or unavailable...' : 'Bot must be running to use the live viewer'}
                            </div>
                        )}
                    </div>
                )}

                {tab === 'inventory' && (
                    <div>
                        <div className="card">
                            <div className="card-title" style={{ marginBottom: 16 }}>Bot Inventory</div>
                            {inventory.length > 0 ? (
                                <div className="inventory-grid">
                                    {Array.from({ length: 36 }, (_, i) => {
                                        const item = inventory.find(it => it && it.slot === i + 9);
                                        return (
                                            <div key={i} className={`inv-slot ${item ? 'has-item' : ''}`} title={item ? `${item.displayName} x${item.count}` : 'Empty'}>
                                                {item && (
                                                    <>
                                                        <span style={{ fontSize: 10, textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                            {item.displayName?.slice(0, 6)}
                                                        </span>
                                                        {item.count > 1 && <span className="count">{item.count}</span>}
                                                    </>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 40 }}>
                                    {isRunning ? 'Loading inventory...' : 'Bot is not running'}
                                </div>
                            )}
                        </div>

                        {/* Hotbar */}
                        <div className="card" style={{ marginTop: 16 }}>
                            <div className="card-title" style={{ marginBottom: 12 }}>Hotbar</div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: 4 }}>
                                {Array.from({ length: 9 }, (_, i) => {
                                    const item = inventory.find(it => it && it.slot === i + 36);
                                    return (
                                        <div key={i} className={`inv-slot ${item ? 'has-item' : ''}`} title={item ? `${item.displayName} x${item.count}` : 'Empty'}>
                                            {item && (
                                                <>
                                                    <span style={{ fontSize: 10, textAlign: 'center' }}>{item.displayName?.slice(0, 6)}</span>
                                                    {item.count > 1 && <span className="count">{item.count}</span>}
                                                </>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )}

                {tab === 'chat' && (
                    <div className="card">
                        <div className="card-title" style={{ marginBottom: 16 }}>In-Game Chat</div>
                        <div className="chat-container">
                            <div className="chat-messages" ref={chatRef}>
                                {messages.length === 0 && (
                                    <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>
                                        No chat messages yet
                                    </div>
                                )}
                                {messages.map((msg, i) => (
                                    <div key={i} className="chat-msg">
                                        {msg.type === 'whisper' ? (
                                            <span className="whisper">[{msg.sender} whispers] {msg.message}</span>
                                        ) : msg.type === 'system' ? (
                                            <span className="system">{msg.message}</span>
                                        ) : (
                                            <><span className="sender">&lt;{msg.sender}&gt;</span> {msg.message}</>
                                        )}
                                    </div>
                                ))}
                            </div>
                            <form className="chat-input-bar" onSubmit={handleChat}>
                                <input
                                    placeholder={isRunning ? 'Type a message...' : 'Bot is not running'}
                                    value={chatInput}
                                    onChange={(e) => setChatInput(e.target.value)}
                                    disabled={!isRunning}
                                />
                                <button type="submit" disabled={!isRunning}><Send size={14} /></button>
                            </form>
                        </div>
                    </div>
                )}

                {tab === 'behaviors' && (
                    <div>
                        <div className="grid-2">
                            <BehaviorCard
                                icon={<Utensils />} title="Auto Eat" description="Automatically eats food when hunger drops"
                                enabled={status.behaviors?.autoEat} always
                            />
                            <BehaviorCard
                                icon={<Swords />} title="Mob Farm" description="Attacks hostile mobs with best sword"
                                enabled={status.behaviors?.combat}
                                onToggle={(on) => handleBehavior('combat', on, { targetHostile: true, useSword: true })}
                                config={[
                                    { label: 'Attack Range', key: 'attackRange', type: 'number', default: 4 },
                                    { label: 'Target Players', key: 'targetPlayers', type: 'toggle', default: false },
                                ]}
                            />
                            <BehaviorCard
                                icon={<TreePine />} title="Tree Chopper" description="Chops trees, sorts wood, returns at night"
                                enabled={status.behaviors?.treeChopper}
                                onToggle={(on) => handleBehavior('treeChopper', on, {})}
                                config={[
                                    { label: 'Wood Type', key: 'woodType', type: 'select', options: ['any', 'oak', 'birch', 'spruce', 'dark_oak', 'acacia', 'jungle'], default: 'any' },
                                    { label: 'Search Radius', key: 'searchRadius', type: 'number', default: 64 },
                                    { label: 'Night Return Cmd', key: 'nightReturnCommand', type: 'text', default: '' },
                                ]}
                            />
                            <BehaviorCard
                                icon={<Pickaxe />} title="Item Gatherer" description="Mines specific blocks and stores in chests"
                                enabled={status.behaviors?.itemGatherer}
                                onToggle={(on) => handleBehavior('itemGatherer', on, {})}
                                config={[
                                    { label: 'Target Block', key: 'targetBlock', type: 'text', default: 'dirt' },
                                    { label: 'Search Radius', key: 'searchRadius', type: 'number', default: 64 },
                                    { label: 'Night Return Cmd', key: 'nightReturnCommand', type: 'text', default: '' },
                                ]}
                            />
                            <BehaviorCard
                                icon={<Crosshair />} title="XP Farm (Auto Clicker)" description="Stands still and attacks entities or clicks"
                                enabled={status.behaviors?.autoClicker}
                                onToggle={(on) => handleBehavior('autoClicker', on, { interval: 600, swingAlways: true })}
                                config={[
                                    { label: 'Click Interval (ms)', key: 'interval', type: 'number', default: 600 },
                                    { label: 'Swing Always', key: 'swingAlways', type: 'toggle', default: true },
                                ]}
                            />
                        </div>
                    </div>
                )}

                {tab === 'navigation' && (
                    <div className="grid-2">
                        <div className="card">
                            <div className="card-title" style={{ marginBottom: 16 }}>Goto Position</div>
                            <form onSubmit={handleGoto}>
                                <div className="grid-3">
                                    <div className="input-group">
                                        <label>X</label>
                                        <input className="input" type="number" placeholder="0" value={gotoInput.x}
                                            onChange={(e) => setGotoInput({ ...gotoInput, x: e.target.value })} required />
                                    </div>
                                    <div className="input-group">
                                        <label>Y</label>
                                        <input className="input" type="number" placeholder="64" value={gotoInput.y}
                                            onChange={(e) => setGotoInput({ ...gotoInput, y: e.target.value })} required />
                                    </div>
                                    <div className="input-group">
                                        <label>Z</label>
                                        <input className="input" type="number" placeholder="0" value={gotoInput.z}
                                            onChange={(e) => setGotoInput({ ...gotoInput, z: e.target.value })} required />
                                    </div>
                                </div>
                                <button type="submit" className="btn btn-primary" disabled={!isRunning} style={{ width: '100%', justifyContent: 'center' }}>
                                    <Navigation size={14} /> Navigate
                                </button>
                            </form>
                        </div>

                        <div className="card">
                            <div className="card-title" style={{ marginBottom: 16 }}>Current Position</div>
                            {status.position ? (
                                <div style={{ fontFamily: 'var(--font-mono)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                                        <span style={{ color: 'var(--text-muted)' }}>X</span>
                                        <strong>{status.position.x}</strong>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                                        <span style={{ color: 'var(--text-muted)' }}>Y</span>
                                        <strong>{status.position.y}</strong>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0' }}>
                                        <span style={{ color: 'var(--text-muted)' }}>Z</span>
                                        <strong>{status.position.z}</strong>
                                    </div>
                                    <button className="btn btn-ghost btn-sm" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }}
                                        onClick={() => setGotoInput({ x: status.position.x, y: status.position.y, z: status.position.z })}>
                                        Copy to Goto
                                    </button>
                                </div>
                            ) : (
                                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>Not connected</div>
                            )}
                        </div>

                        <div className="card">
                            <div className="card-title" style={{ marginBottom: 16 }}>Follow Player</div>
                            <form onSubmit={handleFollow}>
                                <div className="input-group" style={{ marginBottom: 12 }}>
                                    <label>Player Username</label>
                                    <input className="input" type="text" placeholder="e.g. Notch" value={followInput}
                                        onChange={(e) => setFollowInput(e.target.value)} required />
                                </div>
                                <button type="submit" className="btn btn-primary" disabled={!isRunning} style={{ width: '100%', justifyContent: 'center' }}>
                                    <Eye size={14} /> Follow Target
                                </button>
                            </form>
                        </div>
                    </div>
                )}
            </div>
        </>
    );
}

function BehaviorCard({ icon, title, description, enabled, onToggle, config, always }) {
    const [showConfig, setShowConfig] = useState(false);
    const [configValues, setConfigValues] = useState({});

    return (
        <div className="card">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <div style={{
                    width: 40, height: 40, borderRadius: 'var(--radius-sm)',
                    background: enabled ? 'rgba(34, 197, 94, 0.15)' : 'var(--bg-input)',
                    border: `1px solid ${enabled ? 'rgba(34, 197, 94, 0.3)' : 'var(--border-primary)'}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: enabled ? 'var(--accent-green)' : 'var(--text-muted)',
                    flexShrink: 0,
                }}>
                    {icon}
                </div>
                <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div className="card-title" style={{ fontSize: 14 }}>{title}</div>
                        {!always && (
                            <input type="checkbox" className="toggle" checked={!!enabled}
                                onChange={(e) => onToggle(e.target.checked)} />
                        )}
                        {always && <span className="badge badge-running">Always On</span>}
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{description}</p>

                    {config && config.length > 0 && (
                        <>
                            <button className="btn btn-ghost btn-sm" style={{ marginTop: 8, fontSize: 11 }}
                                onClick={() => setShowConfig(!showConfig)}>
                                {showConfig ? 'Hide' : 'Configure'}
                            </button>
                            {showConfig && (
                                <div style={{ marginTop: 12 }}>
                                    {config.map(c => (
                                        <div key={c.key} className="input-group" style={{ marginBottom: 8 }}>
                                            <label style={{ fontSize: 10 }}>{c.label}</label>
                                            {c.type === 'select' ? (
                                                <select className="input" style={{ fontSize: 12, padding: '6px 10px' }}
                                                    value={configValues[c.key] || c.default}
                                                    onChange={(e) => setConfigValues({ ...configValues, [c.key]: e.target.value })}>
                                                    {c.options.map(o => <option key={o} value={o}>{o}</option>)}
                                                </select>
                                            ) : c.type === 'toggle' ? (
                                                <input type="checkbox" className="toggle"
                                                    checked={configValues[c.key] || c.default}
                                                    onChange={(e) => setConfigValues({ ...configValues, [c.key]: e.target.checked })} />
                                            ) : (
                                                <input className="input" type={c.type} style={{ fontSize: 12, padding: '6px 10px' }}
                                                    placeholder={String(c.default)}
                                                    value={configValues[c.key] || ''}
                                                    onChange={(e) => setConfigValues({ ...configValues, [c.key]: e.target.value })} />
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
