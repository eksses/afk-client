import { BrowserRouter, Routes, Route, NavLink, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import BotDetail from './pages/BotDetail';
import Admin from './pages/Admin';
import { LayoutDashboard, Bot, Settings, Shield, LogOut, Wifi, WifiOff } from 'lucide-react';
import { useSocket } from './context/SocketContext';

function AppRoutes() {
    const { user, loading, logout } = useAuth();

    if (loading) {
        return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}><div className="spinner" /></div>;
    }

    if (!user) return <Login />;

    return (
        <SocketProvider>
            <div className="app-layout">
                <Sidebar user={user} onLogout={logout} />
                <div className="main-content">
                    <Routes>
                        <Route path="/" element={<Dashboard />} />
                        <Route path="/bot/:id" element={<BotDetail />} />
                        {user.role === 'ADMIN' && <Route path="/admin" element={<Admin />} />}
                        <Route path="*" element={<Navigate to="/" />} />
                    </Routes>
                </div>
            </div>
        </SocketProvider>
    );
}

function Sidebar({ user, onLogout }) {
    const { connected } = useSocket();

    return (
        <nav className="sidebar">
            <div className="sidebar-header">
                <div className="sidebar-logo">
                    <div className="sidebar-logo-icon">🤖</div>
                    <div>
                        <h1>AFK Bot</h1>
                        <span>Platform v1.0</span>
                    </div>
                </div>
            </div>

            <div className="sidebar-nav">
                <div className="nav-section-title">Main</div>
                <NavLink to="/" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} end>
                    <LayoutDashboard size={18} />
                    <span>Dashboard</span>
                </NavLink>

                {user.role === 'ADMIN' && (
                    <>
                        <div className="nav-section-title">Administration</div>
                        <NavLink to="/admin" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                            <Shield size={18} />
                            <span>Admin Panel</span>
                        </NavLink>
                    </>
                )}

                <div className="nav-section-title">Account</div>
                <div className="nav-item" style={{ fontSize: 12, cursor: 'default' }}>
                    {connected ? <Wifi size={16} style={{ color: 'var(--accent-green)' }} /> : <WifiOff size={16} style={{ color: 'var(--accent-red)' }} />}
                    <span>{connected ? 'Connected' : 'Disconnected'}</span>
                </div>
            </div>

            <div className="sidebar-footer">
                <div className="user-card">
                    <div className="user-avatar">{user.username[0].toUpperCase()}</div>
                    <div className="user-info">
                        <div className="name">{user.username}</div>
                        <div className="role">{user.tier?.name || 'Free'} · {user.role}</div>
                    </div>
                    <button className="btn btn-icon btn-ghost btn-sm" onClick={onLogout} title="Logout">
                        <LogOut size={16} />
                    </button>
                </div>
            </div>
        </nav>
    );
}

export default function App() {
    return (
        <BrowserRouter>
            <AuthProvider>
                <AppRoutes />
            </AuthProvider>
        </BrowserRouter>
    );
}
