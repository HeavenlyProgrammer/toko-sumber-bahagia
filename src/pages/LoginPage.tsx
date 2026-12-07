import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';

export function LoginPage() {
  const { user, needsSetup, loading, login, setupOwner } = useAuth();
  const [email, setEmail] = useState('budi@sumberbahagia.id');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [supervisorPin, setSupervisorPin] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberSession, setRememberSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!loading && user) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsSetup) {
        if (password.length < 6) {
          setError('Kata sandi minimal 6 karakter.');
          setSubmitting(false);
          return;
        }
        if (password !== confirmPassword) {
          setError('Konfirmasi kata sandi tidak cocok.');
          setSubmitting(false);
          return;
        }
        if (!/^\d{6,8}$/.test(supervisorPin.trim())) {
          setError('PIN Supervisor harus 6-8 digit angka.');
          setSubmitting(false);
          return;
        }
        await setupOwner(setupToken.trim(), password, supervisorPin.trim());
      } else {
        await login(email.trim(), password);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Gagal terhubung ke server.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-warm-canvas flex items-center justify-center p-6">
      <section className="w-full max-w-md bg-surface rounded-xl border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.06)] overflow-hidden">
        {/* Top Brand Logo Header */}
        <div className="bg-white px-8 py-6 border-b border-border-subtle flex items-center justify-center">
          <img
            src="/assets/aistudio/image_cee08eab.png"
            alt="Toko Sumber Bahagia"
            className="h-28 w-auto max-w-full object-contain"
          />
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-8 flex flex-col gap-5">
          <div>
            <h1 className="font-headline text-[18px] font-semibold text-on-surface">
              {needsSetup ? 'Aktivasi Akun Owner Pertama' : 'Masuk ke Akun Staf'}
            </h1>
            <p className="text-[13px] text-text-muted mt-1">
              {needsSetup
                ? 'Atur kata sandi awal untuk akun Owner (budi@sumberbahagia.id) & staf aktif sebelum mulai.'
                : 'Gunakan email dan kata sandi terdaftar sesuai peran Anda.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger-text flex items-start gap-2"
            >
              <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">error</span>
              <span>{error}</span>
            </div>
          )}

          {needsSetup ? (
            <>
              <div className="rounded bg-primary-soft px-3.5 py-2.5 text-[12px] text-on-primary-soft">
                Akun utama: <strong className="font-semibold">budi@sumberbahagia.id</strong> (Owner)
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">Kata Sandi Baru</span>
                <div className="relative">
                  <span
                    className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                    aria-hidden="true"
                  >
                    lock
                  </span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    required
                    minLength={6}
                    className="w-full rounded border border-border-subtle bg-surface pl-10 pr-11 py-2.5 text-[14px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label="Tampilkan kata sandi"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-on-surface p-1"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">Konfirmasi Kata Sandi</span>
                <div className="relative">
                  <span
                    className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                    aria-hidden="true"
                  >
                    lock_reset
                  </span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi kata sandi"
                    required
                    minLength={6}
                    className="w-full rounded border border-border-subtle bg-surface pl-10 pr-4 py-2.5 text-[14px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">Kode Setup (SETUP_TOKEN di server)</span>
                <input
                  type="password"
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  autoComplete="off"
                  className="w-full rounded border border-border-subtle bg-surface px-4 py-2.5 text-[14px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">
                  PIN Supervisor (Otorisasi Void / Retur / Diskon Khusus)
                </span>
                <div className="relative">
                  <span
                    className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                    aria-hidden="true"
                  >
                    pin
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6,8}"
                    value={supervisorPin}
                    onChange={(e) => setSupervisorPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="6-8 digit angka"
                    className="w-full rounded border border-border-subtle bg-surface pl-10 pr-4 py-2.5 text-[14px] text-on-surface tabular-nums focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              </label>
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">Email Staf</span>
                <div className="relative">
                  <span
                    className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                    aria-hidden="true"
                  >
                    mail
                  </span>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="username"
                    className="w-full rounded border border-border-subtle bg-surface pl-10 pr-4 py-2.5 text-[14px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              </label>

              {/* Quick role email switcher */}
              <div className="flex flex-wrap items-center gap-1.5 -mt-2">
                <span className="text-[11px] text-text-muted mr-1">Akun staf:</span>
                {[
                  { label: 'Budi (Owner)', mail: 'budi@sumberbahagia.id' },
                  { label: 'Siti (Kasir)', mail: 'siti@sumberbahagia.id' },
                  { label: 'Agus (Gudang)', mail: 'agus@sumberbahagia.id' },
                ].map((acc) => (
                  <button
                    key={acc.mail}
                    type="button"
                    onClick={() => setEmail(acc.mail)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                      email === acc.mail
                        ? 'bg-primary-soft border-primary text-on-primary-soft'
                        : 'bg-surface-subtle border-border-subtle text-on-surface-subtle hover:border-primary'
                    }`}
                  >
                    {acc.label}
                  </button>
                ))}
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-on-surface-subtle">Kata Sandi</span>
                <div className="relative">
                  <span
                    className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                    aria-hidden="true"
                  >
                    lock
                  </span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
                    required
                    autoComplete="current-password"
                    className="w-full rounded border border-border-subtle bg-surface pl-10 pr-11 py-2.5 text-[14px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label="Tampilkan kata sandi"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-on-surface p-1"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </label>

              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle">
                  <input
                    type="checkbox"
                    checked={rememberSession}
                    onChange={(e) => setRememberSession(e.target.checked)}
                    className="rounded border-border-subtle text-primary focus:ring-primary"
                  />
                  <span>Ingat sesi 12 jam</span>
                </label>
                <span className="text-[12px] font-medium text-primary">Hubungi Owner jika lupa</span>
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-primary hover:bg-on-primary-soft disabled:opacity-60 text-on-primary rounded py-3 px-4 font-semibold text-[14px] transition-colors duration-150"
          >
            {submitting
              ? 'Memproses...'
              : needsSetup
                ? 'Aktifkan Akun Owner & Masuk'
                : 'Masuk ke Dashboard'}
          </button>

          <div className="rounded bg-surface-subtle px-3.5 py-2.5 flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[16px] text-highlight shrink-0" aria-hidden="true">
              shield
            </span>
            <p className="text-[11px] text-on-surface-subtle">
              Akun terkunci otomatis 15 menit setelah 5 kali percobaan gagal.
            </p>
          </div>
        </form>
      </section>
    </main>
  );
}
