import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useSocket } from '../context/SocketContext';
import { Play, Square, Trash2, Plus, Server, Heart, Utensils, MapPin } from 'lucide-react';

export default function Dashboard() {
    const [bots, setBots] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showCreate, setShowCreate] = useState(false);
    const navigate = useNavigate();
    const { socket } = useSocket();

    const loadBots = async () => {
        try {
            const data = await api.getBots();
            setBots(data);
        } catch (e) {
            console.error('Failed to load bots:', e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { loadBots(); }, []);

    // Listen for status updates
    useEffect(() => {
        if (!socket) return;
        const handler = (status) => {
            setBots(prev => prev.map(b => {
                if (status.botId === b.id || status.status) {
                    return { ...b, liveStatus: { ...b.liveStatus, ...status } };
                }
                return b;
            }));
        };

        bots.forEach(b => {
            socket.on(`bot:status:${b.id}`, (s) => {
                setBots(prev => prev.map(bot =>
                    bot.id === b.id ? { ...bot, liveStatus: { ...bot.liveStatus, ...s } } : bot
                ));
            });
        });

        return () => {
            bots.forEach(b => socket.off(`bot:status:${b.id}`));
        };
    }, [socket, bots.length]);

    const handleStart = async (id, e) => {
        e.stopPropagation();
        try {
            await api.startBot(id);
            loadBots();
        } catch (err) { alert(err.message); }
    };

    const handleStop = async (id, e) => {
        e.stopPropagation();
        try {
            await api.stopBot(id);
            loadBots();
        } catch (err) { alert(err.message); }
    };

    const handleDelete = async (id, e) => {
        e.stopPropagation();
        if (!confirm('Delete this bot?')) return;
        try {
            await api.deleteBot(id);
            loadBots();
        } catch (err) { alert(err.message); }
    };

    const getStatusBadge = (bot) => {
        const status = bot.liveStatus?.status || bot.status;
        return (
            <span className={`badge badge-${status}`}>
                <span className="badge-dot" />
                {status}
            </span>
        );
    };

    if (loading) {
        return <div className="page-body" style={{ display: 'flex', justifyContent: 'center', paddingTop: 80 }}><div className="spinner" /></div>;
    }

    return (
        <>
            <div className="page-header">
                <div>
                    <h2>Dashboard</h2>
                    <p>{bots.length} bot{bots.length !== 1 ? 's' : ''} configured</p>
                </div>
                <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
                    <Plus size={16} /> New Bot
                </button>
            </div>

            <div className="page-body">
                {bots.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-state-icon">🤖</div>
                        <h3>No Bots Yet</h3>
                        <p>Create your first Minecraft bot to get started. Configure server details, behaviors, and watch it in action.</p>
                        <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
                            <Plus size={16} /> Create First Bot
                        </button>
                    </div>
                ) : (
                    <div className="grid-auto">
                        {bots.map(bot => (
                            <div key={bot.id} className="card" onClick={() => navigate(`/bot/${bot.id}`)} style={{ cursor: 'pointer' }}>
                                <div className="card-header">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                        <div style={{
                                            width: 36, height: 36, borderRadius: 'var(--radius-sm)',
                                            background: 'var(--gradient-primary)', display: 'flex',
                                            alignItems: 'center', justifyContent: 'center', fontSize: 18
                                        }}>🤖</div>
                                        <div>
                                            <div className="card-title">{bot.name}</div>
                                            <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                                                <Server size={11} /> {bot.serverHost}:{bot.serverPort}
                                            </div>
                                        </div>
                                    </div>
                                    {getStatusBadge(bot)}
                                </div>

                                {/* Live stats */}
                                {bot.liveStatus?.health !== undefined && (
                                    <div style={{ marginBottom: 12 }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Heart size={11} /> Health</span>
                                            <span>{Math.round(bot.liveStatus.health)}/20</span>
                                        </div>
                                        <div className="stat-bar">
                                            <div className="stat-bar-fill stat-bar-health" style={{ width: `${(bot.liveStatus.health / 20) * 100}%` }} />
                                        </div>

                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, marginTop: 8 }}>
                                            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><Utensils size={11} /> Food</span>
                                            <span>{Math.round(bot.liveStatus.food)}/20</span>
                                        </div>
                                        <div className="stat-bar">
                                            <div className="stat-bar-fill stat-bar-food" style={{ width: `${(bot.liveStatus.food / 20) * 100}%` }} />
                                        </div>
                                    </div>
                                )}

                                {/* Position */}
                                {bot.liveStatus?.position && (
                                    <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4, marginBottom: 12 }}>
                                        <MapPin size={11} />
                                        X: {bot.liveStatus.position.x} Y: {bot.liveStatus.position.y} Z: {bot.liveStatus.position.z}
                                    </div>
                                )}

                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)' }}>
                                    <span style={{ fontFamily: 'var(--font-mono)' }}>{bot.username}</span>
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        {(bot.liveStatus?.status || bot.status) !== 'running' ? (
                                            <button className="btn btn-success btn-sm" onClick={(e) => handleStart(bot.id, e)}>
                                                <Play size={12} /> Start
                                            </button>
                                        ) : (
                                            <button className="btn btn-ghost btn-sm" onClick={(e) => handleStop(bot.id, e)}>
                                                <Square size={12} /> Stop
                                            </button>
                                        )}
                                        <button className="btn btn-icon btn-ghost btn-sm" onClick={(e) => handleDelete(bot.id, e)}>
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {showCreate && <CreateBotModal onClose={() => setShowCreate(false)} onCreated={loadBots} />}
        </>
    );
}

function CreateBotModal({ onClose, onCreated }) {
    const [form, setForm] = useState({
        name: '', serverHost: '', serverPort: 25565,
        username: '', version: '1.20.4', authType: 'offline',
        authMePassword: ''
    });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        try {
            const botData = { ...form };
            // Move authMePassword into config map when sending
            if (botData.authMePassword) {
                botData.config = { authMePassword: botData.authMePassword };
            }
            delete botData.authMePassword;

            await api.createBot(botData);
            onCreated();
            onClose();
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header">
                    <h3>Create New Bot</h3>
                    <button className="btn btn-icon btn-ghost" onClick={onClose}>✕</button>
                </div>

                {error && <div className="login-error">{error}</div>}

                <form onSubmit={handleSubmit}>
                    <div className="input-group">
                        <label>Bot Name</label>
                        <input className="input" placeholder="My AFK Bot" value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                    </div>

                    <div className="grid-2">
                        <div className="input-group">
                            <label>Server Host</label>
                            <input className="input" placeholder="play.example.com" value={form.serverHost}
                                onChange={(e) => setForm({ ...form, serverHost: e.target.value })} required />
                        </div>
                        <div className="input-group">
                            <label>Port</label>
                            <input className="input" type="number" value={form.serverPort}
                                onChange={(e) => setForm({ ...form, serverPort: parseInt(e.target.value) })} />
                        </div>
                    </div>

                    <div className="input-group">
                        <label>Bot Username</label>
                        <input className="input" placeholder="BotPlayer123" value={form.username}
                            onChange={(e) => setForm({ ...form, username: e.target.value })} required />
                    </div>

                    <div className="grid-2">
                        <div className="input-group">
                            <label>Version</label>
                            <select className="input" value={form.version}
                                onChange={(e) => setForm({ ...form, version: e.target.value })}>
                                <option value="1.20.4">1.20.4</option>
                                <option value="1.20.2">1.20.2</option>
                                <option value="1.20.1">1.20.1</option>
                                <option value="1.19.4">1.19.4</option>
                                <option value="1.18.2">1.18.2</option>
                                <option value="1.16.5">1.16.5</option>
                                <option value="1.12.2">1.12.2</option>
                                <option value="1.8.9">1.8.9</option>
                            </select>
                        </div>
                        <div className="input-group">
                            <label>Auth Type</label>
                            <select className="input" value={form.authType}
                                onChange={(e) => setForm({ ...form, authType: e.target.value })}>
                                <option value="offline">Offline (Cracked)</option>
                                <option value="microsoft">Microsoft</option>
                            </select>
                        </div>
                    </div>

                    {form.authType === 'offline' && (
                        <div className="input-group">
                            <label>AuthMe Password (Optional)</label>
                            <input className="input" type="password" placeholder="Leave blank if not required" value={form.authMePassword}
                                onChange={(e) => setForm({ ...form, authMePassword: e.target.value })} />
                            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                                The bot will automatically type /register and /login on join.
                            </p>
                        </div>
                    )}

                    <div className="modal-actions">
                        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
                        <button type="submit" className="btn btn-primary" disabled={loading}>
                            {loading ? <div className="spinner" /> : 'Create Bot'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
