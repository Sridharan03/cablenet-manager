import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Database,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { AuthStatusResponse, AuthUser } from '../lib/types.ts';
import { PalaceCableLogo } from './PalaceCableLogo.tsx';
import { PalaceNetworkScene } from './PalaceNetworkScene.tsx';

interface AuthViewProps {
  status: AuthStatusResponse;
  onAuthenticated: (user: AuthUser) => void;
  onRetryConnection: () => void;
  retrying: boolean;
}

type IntroStage = 'intro' | 'transition' | 'ready';

interface LogoTargetTransform {
  dx: number;
  dy: number;
  scale: number;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
  const [exiting, setExiting] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  // WebGL backdrop telemetry (used to skip heavy backdrop-blur over software WebGL)
  const [webglMode, setWebglMode] = useState<'webgl' | 'fallback'>('webgl');
  const [isSoftwareGl, setIsSoftwareGl] = useState(false);

  // Cinematic 3-second intro -> logo morph -> ready login state
  const [stage, setStage] = useState<IntroStage>(() =>
    prefersReducedMotion() || !status.dbReady ? 'ready' : 'intro',
  );
  const [introEntered, setIntroEntered] = useState<boolean>(() =>
    prefersReducedMotion() || !status.dbReady,
  );
  const [logoTarget, setLogoTarget] = useState<LogoTargetTransform>({
    dx: 0,
    dy: 0,
    scale: 1,
  });

  const logoWrapRef = useRef<HTMLDivElement | null>(null);
  const logoParallaxRef = useRef<HTMLDivElement | null>(null);
  const logoSlotRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const handleWebglState = useCallback((mode: 'webgl' | 'fallback', software: boolean) => {
    setWebglMode(mode);
    setIsSoftwareGl(software);
  }, []);

  const measureLogoTarget = useCallback((): LogoTargetTransform | null => {
    const slotEl = logoSlotRef.current;
    const wrapEl = logoWrapRef.current;
    if (!slotEl || !wrapEl) return null;

    const slotRect = slotEl.getBoundingClientRect();
    if (slotRect.width === 0 || slotRect.height === 0) return null;

    const baseWidth = wrapEl.offsetWidth || 1;
    const baseHeight = wrapEl.offsetHeight || 1;

    const viewportCx = window.innerWidth / 2;
    const viewportCy = window.innerHeight / 2;
    const slotCx = slotRect.left + slotRect.width / 2;
    const slotCy = slotRect.top + slotRect.height / 2;

    const scale = Math.min(slotRect.width / baseWidth, slotRect.height / baseHeight);
    return {
      dx: slotCx - viewportCx,
      dy: slotCy - viewportCy,
      scale: Number.isFinite(scale) && scale > 0 ? scale : 0.25,
    };
  }, []);

  // Subtle pointer parallax applied directly to DOM node during intro (no React re-renders)
  useEffect(() => {
    if (stage !== 'intro' || prefersReducedMotion()) {
      if (logoParallaxRef.current) {
        logoParallaxRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      return;
    }

    const onPointerMove = (e: PointerEvent) => {
      if (!logoParallaxRef.current) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      logoParallaxRef.current.style.transform = `translate3d(${(nx * 14).toFixed(1)}px, ${(ny * 10).toFixed(1)}px, 0)`;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [stage]);

  // Sequence the ~3-second intro every time the login page loads
  useEffect(() => {
    if (!status.dbReady) {
      setStage('ready');
      setIntroEntered(true);
      return;
    }

    if (prefersReducedMotion()) {
      setStage('ready');
      setIntroEntered(true);
      return;
    }

    const rafId = requestAnimationFrame(() => {
      setIntroEntered(true);
    });

    const transitionTimer = window.setTimeout(() => {
      const next = measureLogoTarget();
      if (next) setLogoTarget(next);
      setStage('transition');
    }, 2250);

    const readyTimer = window.setTimeout(() => {
      const next = measureLogoTarget();
      if (next) setLogoTarget(next);
      setStage('ready');
    }, 3150);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(transitionTimer);
      window.clearTimeout(readyTimer);
    };
  }, [status.dbReady, measureLogoTarget]);

  // Keep the single shared logo element glued to the login card slot after intro
  useLayoutEffect(() => {
    if (!status.dbReady || stage === 'intro') return;

    const syncPosition = () => {
      const next = measureLogoTarget();
      if (next) setLogoTarget(next);
    };

    syncPosition();
    window.addEventListener('resize', syncPosition);
    window.addEventListener('scroll', syncPosition, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && cardRef.current) {
      observer = new ResizeObserver(syncPosition);
      observer.observe(cardRef.current);
    }

    return () => {
      window.removeEventListener('resize', syncPosition);
      window.removeEventListener('scroll', syncPosition);
      observer?.disconnect();
    };
  }, [status.dbReady, stage, error, measureLogoTarget]);

  const finishAuthenticated = (user: AuthUser) => {
    if (prefersReducedMotion()) {
      onAuthenticated(user);
      return;
    }
    setExiting(true);
    window.setTimeout(() => {
      onAuthenticated(user);
    }, 300);
  };

  const handleSetupOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/auth/setup-owner', {
        method: 'POST',
        body: JSON.stringify({ name, username, phone, password }),
      });
      finishAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create owner account.');
      setShakeKey((k) => k + 1);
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
      finishAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
      setShakeKey((k) => k + 1);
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

  const allowBlur = webglMode === 'fallback' || !isSoftwareGl;
  const cardSurfaceClass = allowBlur
    ? 'bg-[#06132F]/75 backdrop-blur-xl'
    : 'bg-[#06132F]/[0.92]';

  const inputClassName =
    'w-full min-h-[46px] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-400/90 bg-[#040d22]/75 border border-[#078BFF]/25 rounded-xl focus:outline-none focus:border-[#00D4FF] focus:ring-2 focus:ring-[#078BFF]/35 transition-all';

  if (!status.dbReady) {
    const needsMigration = status.dbCode === 'MIGRATION_REQUIRED';

    return (
      <div className="relative min-h-screen bg-[#06132F] flex items-center justify-center p-4 sm:p-8 text-white overflow-hidden">
        <PalaceNetworkScene onWebglState={handleWebglState} />

        <div
          className={`cablenet-card-enter relative z-10 w-full max-w-2xl rounded-2xl ${cardSurfaceClass} border border-[#00D4FF]/25 shadow-[0_24px_64px_rgba(6,19,47,0.8),0_0_40px_rgba(7,87,217,0.22)] p-6 sm:p-8`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/10">
            <div className="flex items-center gap-3 min-w-0">
              <PalaceCableLogo size="sidebar" surface="dark" />
              <div className="min-w-0">
                <span className="block font-display text-lg font-bold tracking-tight text-white">
                  Palace Cable
                </span>
                <span className="block text-xs font-medium text-[#7ddfff]">
                  Cable TV &amp; Wi-Fi Broadband Operations
                </span>
              </div>
            </div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00D4FF]">
              <Database className="w-4 h-4 shrink-0" />
              <span>
                {needsMigration ? 'Migration Pending' : 'Database Connection Required'}
              </span>
            </div>
          </div>

          {error && (
            <div className="mt-5 p-3.5 rounded-xl bg-rose-950/75 border border-rose-400/40 text-sm text-rose-100">
              {error}
            </div>
          )}

          <div
            className={`mt-5 p-4 rounded-xl border text-sm ${
              needsMigration
                ? 'bg-[#0757D9]/20 border-[#078BFF]/40 text-sky-100'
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
                  <span className="font-mono text-xs bg-[#040d22]/85 border border-white/10 text-[#00D4FF] px-1.5 py-0.5 rounded">
                    console.neon.tech
                  </span>{' '}
                  and create a project (select Asia Pacific / Singapore or Mumbai).
                </li>
                <li>
                  In your Neon Dashboard → <strong className="text-white">Connect</strong>: copy the{' '}
                  <strong className="text-white">Pooled connection</strong> string (contains{' '}
                  <code className="font-mono text-xs bg-[#040d22]/85 border border-white/10 text-[#7ddfff] px-1.5 py-0.5 rounded">
                    -pooler
                  </code>
                  ) as{' '}
                  <code className="font-mono text-xs bg-[#040d22]/85 border border-white/10 text-[#00D4FF] px-1.5 py-0.5 rounded">
                    DATABASE_URL
                  </code>
                  , and uncheck &ldquo;Connection pooling&rdquo; to copy the direct string as{' '}
                  <code className="font-mono text-xs bg-[#040d22]/85 border border-white/10 text-[#00D4FF] px-1.5 py-0.5 rounded">
                    DIRECT_URL
                  </code>
                  .
                </li>
                <li>
                  Open AI Studio <strong className="text-white">Settings → Secrets</strong> and add
                  both{' '}
                  <code className="font-mono text-xs bg-[#040d22]/85 border border-white/10 text-[#00D4FF] px-1.5 py-0.5 rounded">
                    DATABASE_URL
                  </code>{' '}
                  and{' '}
                  <code className="font-mono text-xs bg-[#040d22]/85 border border-white/10 text-[#00D4FF] px-1.5 py-0.5 rounded">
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
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 palace-btn-gradient text-white text-sm font-semibold rounded-xl hover:brightness-110 disabled:opacity-60 transition-all shadow-lg shadow-[#0757D9]/35 whitespace-nowrap shrink-0"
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

  // Compute outer compositor-only transform for the SINGLE shared logo DOM node
  const isIntro = stage === 'intro';
  const isTransition = stage === 'transition';
  const logoOpacity = exiting ? 0 : isIntro ? (introEntered ? 1 : 0) : 1;
  const logoTransform = isIntro
    ? `translate3d(-50%, -50%, 0) scale(${introEntered ? 1 : 0.84})`
    : `translate3d(calc(-50% + ${logoTarget.dx}px), calc(-50% + ${logoTarget.dy}px), 0) scale(${logoTarget.scale})`;

  const logoTransition = exiting
    ? 'opacity 0.28s ease-out'
    : isIntro
      ? 'transform 0.9s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.8s ease-out'
      : isTransition
        ? 'transform 0.88s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s ease-out'
        : 'none';

  const cardVisible = stage === 'transition' || stage === 'ready';

  return (
    <div className="relative min-h-screen bg-[#06132F] flex items-center justify-center p-4 sm:p-8 text-white overflow-x-hidden overflow-y-auto">
      {/* Real Three.js 3D Networking Scene with automatic WebGL fallback */}
      <PalaceNetworkScene onWebglState={handleWebglState} />

      {/* Subtle deep-navy vignette so login card & logo stay high-contrast */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1] bg-[radial-gradient(ellipse_at_center,rgba(7,87,217,0.12)_0%,rgba(6,19,47,0.52)_62%,rgba(6,19,47,0.82)_100%)]"
      />

      {/* Cinematic Intro Halo & Tagline (fades out during transition) */}
      <div
        aria-hidden={!isIntro}
        className="pointer-events-none fixed inset-0 z-[15] flex flex-col items-center justify-center px-6"
        style={{
          opacity: isIntro && introEntered ? 1 : 0,
          transition: isIntro ? 'opacity 0.85s ease-out 0.25s' : 'opacity 0.45s ease-out',
        }}
      >
        {/* Glowing aura behind center logo */}
        <div className="h-[min(56vw,540px)] w-[min(56vw,540px)] rounded-full bg-[radial-gradient(circle,rgba(0,212,255,0.28)_0%,rgba(7,139,255,0.18)_38%,transparent_72%)] blur-2xl" />

        {/* Intro Tagline positioned cleanly beneath the hero logo */}
        <div
          className="text-center max-w-xl"
          style={{
            position: 'fixed',
            left: '50%',
            top: 'calc(50% + min(21vw, 22vh, 215px) + 46px)',
            width: 'calc(100% - 2rem)',
            transform: isIntro
              ? `translate3d(-50%, ${introEntered ? '0px' : '16px'}, 0)`
              : 'translate3d(-50%, 14px, 0)',
            transition: isIntro
              ? 'transform 0.85s cubic-bezier(0.16, 1, 0.3, 1) 0.25s, opacity 0.7s ease-out 0.25s'
              : 'transform 0.45s ease-in, opacity 0.35s ease-in',
          }}
        >
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-[0.22em] text-white drop-shadow-[0_0_24px_rgba(0,212,255,0.45)]">
            PALACE CABLE
          </h1>
          <p className="mt-2.5 text-sm sm:text-base font-medium tracking-wide text-[#9ce8ff]">
            Connecting Your World Through Cable &amp; Wi-Fi
          </p>
        </div>
      </div>

      {/* SINGLE SHARED OFFICIAL LOGO NODE: morphs continuously from 42% hero width -> login card slot */}
      <div
        ref={logoWrapRef}
        className="pointer-events-none fixed left-1/2 top-1/2 z-30 origin-center will-change-transform"
        style={{
          opacity: logoOpacity,
          transform: logoTransform,
          transition: logoTransition,
        }}
      >
        <div
          ref={logoParallaxRef}
          className={isIntro ? 'palace-logo-float' : ''}
          style={{ transition: isIntro ? 'transform 0.22s ease-out' : 'transform 0.4s ease-out' }}
        >
          <PalaceCableLogo
            size="hero"
            surface="dark"
            sweep={stage === 'intro'}
          />
        </div>
      </div>

      {/* Glassmorphic Login / Setup Card */}
      <div
        className="relative z-20 w-full max-w-[440px] my-6"
        style={{
          opacity: exiting ? 0 : cardVisible ? 1 : 0,
          transform: exiting
            ? 'translate3d(0, -10px, 0) scale(0.985)'
            : cardVisible
              ? 'translate3d(0, 0, 0)'
              : 'translate3d(0, 34px, 0)',
          transition: exiting
            ? 'opacity 0.28s ease-out, transform 0.28s ease-out'
            : 'opacity 0.65s cubic-bezier(0.16, 1, 0.3, 1) 0.22s, transform 0.72s cubic-bezier(0.16, 1, 0.3, 1) 0.18s',
          pointerEvents: cardVisible ? 'auto' : 'none',
        }}
      >
        <div
          key={shakeKey}
          ref={cardRef}
          className={`w-full rounded-[24px] ${cardSurfaceClass} border border-[#00D4FF]/25 shadow-[0_24px_70px_rgba(6,19,47,0.85),0_0_46px_rgba(7,139,255,0.18)] p-6 sm:p-8 ${
            shakeKey > 0 ? 'palace-shake' : ''
          }`}
        >
          {/* Reserved target slot where the single shared logo docks seamlessly */}
          <div className="flex flex-col items-center text-center mb-6">
            <div
              ref={logoSlotRef}
              aria-hidden="true"
              className="h-[88px] w-[88px] sm:h-[94px] sm:w-[94px] mx-auto shrink-0"
            />
            <h2 className="mt-4 font-display text-2xl font-bold tracking-tight text-white">
              {status.hasOwner ? 'Welcome Back' : 'Owner Account Setup'}
            </h2>
            <p className="mt-1 text-sm text-[#a6e6ff]/90">
              {status.hasOwner
                ? 'Secure account access'
                : 'Create your initial Owner account to secure Palace Cable.'}
            </p>
          </div>

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-950/75 border border-rose-400/40 text-sm text-rose-100">
              {error}
            </div>
          )}

          {!status.hasOwner ? (
            <form onSubmit={handleSetupOwner} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#0757D9]/20 border border-[#00D4FF]/30 text-xs text-sky-100 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#00D4FF] shrink-0 mt-0.5" />
                <span>
                  First-run setup: this creates the permanent Owner account in PostgreSQL. Workers
                  can be added later inside Settings.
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
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  Username
                </label>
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
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-[#00D4FF] rounded-lg transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || exiting}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 palace-btn-gradient text-white text-sm font-semibold rounded-xl hover:brightness-110 active:scale-[0.99] disabled:opacity-65 transition-all shadow-[0_10px_28px_rgba(7,139,255,0.35)]"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                {submitting ? 'Creating Owner Account...' : 'Create Owner Account'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#00D4FF]/75 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#00D4FF]/75 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-[#00D4FF] rounded-lg transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || exiting}
                className="w-full min-h-[48px] mt-1 inline-flex items-center justify-center gap-2 px-4 py-3 palace-btn-gradient text-white text-sm font-semibold rounded-xl hover:brightness-110 active:scale-[0.99] disabled:opacity-65 transition-all shadow-[0_10px_28px_rgba(7,139,255,0.35)]"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          )}

          <p className="mt-6 pt-4 border-t border-white/10 text-center text-[11px] text-slate-300/80">
            Palace Cable · Secure session authentication · INR (₹) · Asia/Kolkata
          </p>
        </div>
      </div>
    </div>
  );
}
