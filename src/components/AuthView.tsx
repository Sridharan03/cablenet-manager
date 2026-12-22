import React, { useState } from 'react';
import {
  Database,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  ShieldCheck,
  Tv,
  User,
  UserPlus,
  Wifi,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AuthStatusResponse, AuthUser } from '../lib/types.ts';

interface AuthViewProps {
  status: AuthStatusResponse;
  onAuthenticated: (user: AuthUser) => void;
  onRetryConnection: () => void;
  retrying: boolean;
}

function AuthNetworkBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden select-none"
    >
      {/* Subtle moving glowing orbs (blue Cable & green Broadband) */}
      <div className="cablenet-orb-blue absolute -top-24 -left-20 h-96 w-96 rounded-full bg-blue-600/25 blur-3xl" />
      <div className="cablenet-orb-emerald absolute -bottom-28 -right-20 h-[26rem] w-[26rem] rounded-full bg-emerald-500/20 blur-3xl" />
      <div className="cablenet-orb-blue absolute top-1/3 right-1/4 h-64 w-64 rounded-full bg-sky-500/12 blur-3xl" />

      {/* Subtle network lines & connection points */}
      <svg
        className="absolute inset-0 h-full w-full opacity-35"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        <defs>
          <linearGradient id="cbn-line-blue" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#60a5fa" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id="cbn-line-emerald" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#34d399" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        {/* Primary fiber/cable arcs */}
        <path
          d="M -40 210 Q 340 90 690 250 T 1480 180"
          stroke="url(#cbn-line-blue)"
          strokeWidth="1.25"
          className="cablenet-net-line"
        />
        <path
          d="M -60 660 Q 420 510 820 690 T 1500 540"
          stroke="url(#cbn-line-emerald)"
          strokeWidth="1.25"
          className="cablenet-net-line"
        />
        <path
          d="M 180 -40 Q 290 360 540 520 T 1220 940"
          stroke="url(#cbn-line-blue)"
          strokeWidth="1"
          className="cablenet-net-line"
        />
        <path
          d="M 1240 -20 Q 1080 340 890 480 T 320 930"
          stroke="url(#cbn-line-emerald)"
          strokeWidth="1"
          className="cablenet-net-line"
        />

        {/* Network mesh nodes */}
        <circle cx="240" cy="155" r="3.5" fill="#60a5fa" className="cablenet-net-node" />
        <circle cx="690" cy="250" r="4" fill="#34d399" className="cablenet-net-node" />
        <circle cx="1140" cy="195" r="3.5" fill="#60a5fa" className="cablenet-net-node" />
        <circle cx="420" cy="575" r="3.5" fill="#34d399" className="cablenet-net-node" />
        <circle cx="890" cy="480" r="4" fill="#60a5fa" className="cablenet-net-node" />
        <circle cx="1180" cy="610" r="3.5" fill="#34d399" className="cablenet-net-node" />
        <circle cx="540" cy="520" r="3" fill="#93c5fd" className="cablenet-net-node" />
      </svg>
    </div>
  );
}

function CablenetBrandLockup() {
  return (
    <div className="flex items-center gap-3">
      <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-blue-500 to-emerald-500 p-[1px] shadow-lg shadow-blue-950/50 shrink-0">
        <div className="h-full w-full rounded-[11px] bg-[#0a162e] flex items-center justify-center gap-0.5">
          <Tv className="w-4 h-4 text-blue-400" />
          <Wifi className="w-4 h-4 text-emerald-400" />
        </div>
      </div>
      <div className="min-w-0">
        <span className="block font-display text-lg font-bold tracking-tight text-white">
          CableNet Manager
        </span>
        <span className="block text-xs font-medium text-slate-300">
          Cable TV &amp; Internet Broadband Operations
        </span>
      </div>
    </div>
  );
}

export function AuthView({
  status,
  onAuthenticated,
  onRetryConnection,
  retrying,
}: AuthViewProps) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [migrating, setMigrating] = useState(false);

  const handleSetupOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/setup-owner', {
        method: 'POST',
        body: JSON.stringify({ name, username, phone, password }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create owner account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunInitialMigration = async () => {
    setError(null);
    setMigrating(true);
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/migrate', { method: 'POST' });
      onRetryConnection();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize database tables.');
    } finally {
      setMigrating(false);
    }
  };

  const inputClassName =
    'w-full min-h-[46px] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-400 bg-slate-950/65 border border-slate-700/80 rounded-xl focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/30 transition-colors';

  if (!status.dbReady) {
    const needsMigration = status.dbCode === 'MIGRATION_REQUIRED';

    return (
      <div className="cablenet-auth-gradient relative min-h-screen flex items-center justify-center p-4 sm:p-8 text-slate-100">
        <AuthNetworkBackdrop />

        <div className="cablenet-card-enter relative z-10 w-full max-w-2xl rounded-2xl bg-slate-900/75 backdrop-blur-xl border border-white/15 shadow-2xl p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/10">
            <CablenetBrandLockup />
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-300">
              <Database className="w-4 h-4 shrink-0" />
              <span>
                {needsMigration ? 'Migration Pending' : 'Database Connection Required'}
              </span>
            </div>
          </div>

          {error && (
            <div className="mt-5 p-3.5 rounded-xl bg-rose-950/70 border border-rose-400/40 text-sm text-rose-100">
              {error}
            </div>
          )}

          <div
            className={`mt-5 p-4 rounded-xl border text-sm ${
              needsMigration
                ? 'bg-blue-950/55 border-blue-400/30 text-blue-100'
                : 'bg-amber-950/55 border-amber-400/35 text-amber-100'
            }`}
          >
            <p className="font-semibold">
              {needsMigration
                ? 'PostgreSQL Connected (Migration Pending)'
                : `Database Status: ${status.dbCode}`}
            </p>
            <p className="mt-1 text-slate-100">{status.dbMessage}</p>
            <p className="mt-2 text-xs text-slate-300">
              {needsMigration
                ? 'This runs the non-destructive version-controlled Prisma migration (`prisma migrate deploy`) once to create your tables without dropping or resetting any data.'
                : 'Financial and customer operations are safely paused until PostgreSQL is connected. No sample or temporary data is used.'}
            </p>
          </div>

          {!needsMigration && (
            <div className="mt-6 space-y-3 text-sm text-slate-200">
              <h2 className="font-semibold text-white">Connect Neon PostgreSQL in 4 Steps</h2>
              <ol className="list-decimal list-inside space-y-2.5 leading-relaxed text-slate-300">
                <li>
                  Sign in at{' '}
                  <span className="font-mono text-xs bg-slate-950/80 border border-white/10 text-blue-300 px-1.5 py-0.5 rounded">
                    console.neon.tech
                  </span>{' '}
                  and create a project (select Asia Pacific / Singapore or Mumbai).
                </li>
                <li>
                  In your Neon Dashboard → <strong className="text-white">Connect</strong>: copy the{' '}
                  <strong className="text-white">Pooled connection</strong> string (contains{' '}
                  <code className="font-mono text-xs bg-slate-950/80 border border-white/10 text-emerald-300 px-1.5 py-0.5 rounded">
                    -pooler
                  </code>
                  ) as{' '}
                  <code className="font-mono text-xs bg-slate-950/80 border border-white/10 text-blue-300 px-1.5 py-0.5 rounded">
                    DATABASE_URL
                  </code>
                  , and uncheck &ldquo;Connection pooling&rdquo; to copy the direct string as{' '}
                  <code className="font-mono text-xs bg-slate-950/80 border border-white/10 text-blue-300 px-1.5 py-0.5 rounded">
                    DIRECT_URL
                  </code>
                  .
                </li>
                <li>
                  Open AI Studio <strong className="text-white">Settings → Secrets</strong> and add
                  both{' '}
                  <code className="font-mono text-xs bg-slate-950/80 border border-white/10 text-blue-300 px-1.5 py-0.5 rounded">
                    DATABASE_URL
                  </code>{' '}
                  and{' '}
                  <code className="font-mono text-xs bg-slate-950/80 border border-white/10 text-blue-300 px-1.5 py-0.5 rounded">
                    DIRECT_URL
                  </code>
                  .
                </li>
                <li>
                  Click Retry Connection below, then apply the initial non-destructive database
                  migration.
                </li>
              </ol>
            </div>
          )}

          <div className="mt-6 pt-5 border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
            <span className="text-xs text-slate-400">
              Credentials stay strictly on the server via environment secrets.
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onRetryConnection}
                disabled={retrying || migrating}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 bg-white/10 text-white border border-white/15 text-sm font-medium rounded-xl hover:bg-white/15 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Checking...' : 'Retry Connection'}
              </button>
              {needsMigration && (
                <button
                  type="button"
                  onClick={handleRunInitialMigration}
                  disabled={migrating || retrying}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-blue-500 text-white text-sm font-semibold rounded-xl hover:from-blue-500 hover:to-blue-400 disabled:opacity-60 transition-all shadow-lg shadow-blue-950/40 whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {migrating ? 'Applying Migration...' : 'Apply Initial Database Migration'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="cablenet-auth-gradient relative min-h-screen flex items-center justify-center p-4 sm:p-8 text-slate-100">
      <AuthNetworkBackdrop />

      <div className="cablenet-card-enter relative z-10 w-full max-w-md rounded-2xl bg-slate-900/75 backdrop-blur-xl border border-white/15 shadow-2xl p-6 sm:p-8">
        <div className="mb-6 pb-5 border-b border-white/10">
          <CablenetBrandLockup />
          <p className="text-sm text-slate-300 mt-4">
            {status.hasOwner
              ? 'Sign in with your Owner or Worker credentials.'
              : 'Create your initial Owner account to secure the system.'}
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3.5 rounded-xl bg-rose-950/75 border border-rose-400/40 text-sm text-rose-100">
            {error}
          </div>
        )}

        {!status.hasOwner ? (
          <form onSubmit={handleSetupOwner} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-blue-950/60 border border-blue-400/30 text-xs text-blue-100 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-blue-300 shrink-0 mt-0.5" />
              <span>
                First-run setup: this creates the permanent Owner account in PostgreSQL. Workers can
                be added later inside Settings.
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                Owner Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Sridharan"
                className={inputClassName}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. owner"
                className={inputClassName}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                Mobile Number (Optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile"
                className={inputClassName}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                Password (min 8 characters)
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className={`${inputClassName} pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white rounded-lg"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 bg-gradient-to-r from-blue-600 to-emerald-600 text-white text-sm font-semibold rounded-xl hover:from-blue-500 hover:to-emerald-500 disabled:opacity-60 transition-all shadow-lg shadow-blue-950/50"
            >
              <UserPlus className="w-4 h-4" />
              {submitting ? 'Creating Owner Account...' : 'Create Owner Account'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Username</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                  className={`${inputClassName} pl-10`}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-200 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className={`${inputClassName} pl-10 pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white rounded-lg"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] mt-1 inline-flex items-center justify-center gap-2 px-4 py-3 bg-gradient-to-r from-blue-600 to-blue-500 text-white text-sm font-semibold rounded-xl hover:from-blue-500 hover:to-blue-400 active:scale-[0.99] disabled:opacity-60 transition-all shadow-lg shadow-blue-950/50"
            >
              <Lock className="w-4 h-4" />
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}

        <p className="mt-6 pt-4 border-t border-white/10 text-center text-[11px] text-slate-400">
          Secure session authentication · INR (₹) · Asia/Kolkata
        </p>
      </div>
    </div>
  );
}
