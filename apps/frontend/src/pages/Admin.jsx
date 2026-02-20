import { useState, useEffect } from 'react';
import { api } from '../api';
import { Users, Crown, Shield, Plus, Trash2, Edit3, BarChart3, Globe } from 'lucide-react';

export default function Admin() {
    const [tab, setTab] = useState('tiers');
    const [tiers, setTiers] = useState([]);
    const [users, setUsers] = useState([]);
    const [stats, setStats] = useState({});
    const [showTierModal, setShowTierModal] = useState(false);
    const [editTier, setEditTier] = useState(null);

    useEffect(() => { loadData(); }, []);

    const loadData = async () => {
        try {
            const [t, u, s] = await Promise.all([api.getTiers(), api.getUsers(), api.getStats()]);
            setTiers(t);
            setUsers(u);
            setStats(s);
        } catch (e) { console.error(e); }
    };

    const handleDeleteTier = async (id) => {
        if (!confirm('Delete this tier?')) return;
        try { await api.deleteTier(id); loadData(); } catch (e) { alert(e.message); }
    };

    const handleUpdateUser = async (userId, data) => {
        try { await api.updateUser(userId, data); loadData(); } catch (e) { alert(e.message); }
    };

    const handleDeleteUser = async (id) => {
        if (!confirm('Delete this user and all their bots?')) return;
        try { await api.deleteUser(id); loadData(); } catch (e) { alert(e.message); }
    };

    return (
        <>
            <div className="page-header">
                <div>
                    <h2>Admin Panel</h2>
                    <p>Manage tiers, users, and system settings</p>
                </div>
            </div>

            <div className="page-body">
                {/* Stats row */}
                <div className="grid-4" style={{ marginBottom: 24 }}>
                    {[
                        { label: 'Total Users', value: stats.totalUsers || 0, icon: <Users size={18} />, color: 'var(--accent-blue)' },
                        { label: 'Total Bots', value: stats.totalBots || 0, icon: <Shield size={18} />, color: 'var(--accent-purple)' },
                        { label: 'Running Bots', value: stats.runningBots || 0, icon: <BarChart3 size={18} />, color: 'var(--accent-green)' },
                        { label: 'Proxies', value: stats.totalProxies || 0, icon: <Globe size={18} />, color: 'var(--accent-orange)' },
                    ].map((s, i) => (
                        <div key={i} className="card" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                            <div style={{
                                width: 44, height: 44, borderRadius: 'var(--radius-md)',
                                background: `${s.color}15`, border: `1px solid ${s.color}30`,
                                display: 'flex', alignItems: 'center', justifyContent: 'center', color: s.color,
                            }}>{s.icon}</div>
                            <div>
                                <div style={{ fontSize: 24, fontWeight: 800 }}>{s.value}</div>
                                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.label}</div>
                            </div>
                        </div>
                    ))}
                </div>

                {/* Tabs */}
                <div className="tabs">
                    <button className={`tab ${tab === 'tiers' ? 'active' : ''}`} onClick={() => setTab('tiers')}><Crown size={14} /> Tiers</button>
                    <button className={`tab ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}><Users size={14} /> Users</button>
                </div>

                {tab === 'tiers' && (
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 16 }}>
                            <button className="btn btn-primary" onClick={() => { setEditTier(null); setShowTierModal(true); }}>
                                <Plus size={14} /> New Tier
                            </button>
                        </div>

                        <div className="grid-3">
                            {tiers.map(tier => (
                                <div key={tier.id} className="card">
                                    <div className="card-header">
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                            <Crown size={18} style={{ color: tier.price > 0 ? 'var(--accent-yellow)' : 'var(--text-muted)' }} />
                                            <div className="card-title">{tier.name}</div>
                                        </div>
                                        <div style={{ display: 'flex', gap: 4 }}>
                                            <button className="btn btn-icon btn-ghost btn-sm" onClick={() => { setEditTier(tier); setShowTierModal(true); }}>
                                                <Edit3 size={14} />
                                            </button>
                                            <button className="btn btn-icon btn-ghost btn-sm" onClick={() => handleDeleteTier(tier.id)}>
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                    <div style={{ fontSize: 28, fontWeight: 800, marginBottom: 8 }}>
                                        ${tier.price}<span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 400 }}>/mo</span>
                                    </div>
                                    <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                                        <div style={{ padding: '4px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                                            Max Bots: <strong>{tier.maxBots === -1 ? 'Unlimited' : tier.maxBots}</strong>
                                        </div>
                                        <div style={{ padding: '4px 0' }}>
                                            Users: <strong>{tier._count?.users || 0}</strong>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {tab === 'users' && (
                    <div className="table-container">
                        <table>
                            <thead>
                                <tr>
                                    <th>Username</th>
                                    <th>Email</th>
                                    <th>Role</th>
                                    <th>Tier</th>
                                    <th>Bots</th>
                                    <th>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {users.map(user => (
                                    <tr key={user.id}>
                                        <td><strong>{user.username}</strong></td>
                                        <td style={{ color: 'var(--text-muted)' }}>{user.email || '—'}</td>
                                        <td>
                                            <select className="input" value={user.role} style={{ width: 100, padding: '4px 8px', fontSize: 12 }}
                                                onChange={(e) => handleUpdateUser(user.id, { role: e.target.value })}>
                                                <option value="USER">User</option>
                                                <option value="ADMIN">Admin</option>
                                            </select>
                                        </td>
                                        <td>
                                            <select className="input" value={user.tierId || ''} style={{ width: 120, padding: '4px 8px', fontSize: 12 }}
                                                onChange={(e) => handleUpdateUser(user.id, { tierId: e.target.value })}>
                                                {tiers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                            </select>
                                        </td>
                                        <td>{user._count?.bots || 0}</td>
                                        <td>
                                            <button className="btn btn-icon btn-ghost btn-sm" onClick={() => handleDeleteUser(user.id)}>
                                                <Trash2 size={14} />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {showTierModal && (
                <TierModal
                    tier={editTier}
                    onClose={() => setShowTierModal(false)}
                    onSaved={loadData}
                />
            )}
        </>
    );
}

function TierModal({ tier, onClose, onSaved }) {
    const [form, setForm] = useState({
        name: tier?.name || '',
        maxBots: tier?.maxBots ?? 2,
        price: tier?.price ?? 0,
    });
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            if (tier) {
                await api.updateTier(tier.id, form);
            } else {
                await api.createTier(form);
            }
            onSaved();
            onClose();
        } catch (err) { alert(err.message); }
        finally { setLoading(false); }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header">
                    <h3>{tier ? 'Edit Tier' : 'Create Tier'}</h3>
                    <button className="btn btn-icon btn-ghost" onClick={onClose}>✕</button>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="input-group">
                        <label>Tier Name</label>
                        <input className="input" placeholder="e.g. Premium" value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                    </div>

                    <div className="grid-2">
                        <div className="input-group">
                            <label>Max Bots (-1 = unlimited)</label>
                            <input className="input" type="number" value={form.maxBots}
                                onChange={(e) => setForm({ ...form, maxBots: parseInt(e.target.value) })} />
                        </div>
                        <div className="input-group">
                            <label>Price ($/month)</label>
                            <input className="input" type="number" step="0.01" value={form.price}
                                onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) })} />
                        </div>
                    </div>

                    <div className="modal-actions">
                        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
                        <button type="submit" className="btn btn-primary" disabled={loading}>
                            {loading ? <div className="spinner" /> : (tier ? 'Save Changes' : 'Create Tier')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
