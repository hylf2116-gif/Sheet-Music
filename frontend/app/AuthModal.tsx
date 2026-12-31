'use client';

import { useEffect, useState } from 'react';
import Glyph from './Glyph';
import { supabase } from '../lib/supabase';
import { DIALS, guessDial, loginEmail, phoneSignupOpen, type Dial } from '../lib/account';
import { useT } from '../lib/i18n';

type Tab = 'login' | 'signup';

function friendlyError(raw: string): string {
  const msg = raw.toLowerCase();
  if (msg.includes('invalid login credentials') || msg.includes('invalid credentials'))
    return 'Wrong account or password.';
  if (msg.includes('email not confirmed'))
    return 'Please confirm your email address before signing in.';
  if (msg.includes('user already registered') || msg.includes('already exists') || msg.includes('already been registered'))
    return 'This account already exists. Log in instead.';
  if (msg.includes('password should be at least') || msg.includes('password must be'))
    return 'Password must be at least 6 characters.';
  if (msg.includes('unable to validate email') || msg.includes('invalid email'))
    return 'Please enter a valid email address.';
  if (msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('over_email_send_rate_limit'))
    return 'Too many attempts. Please wait a moment and try again.';
  if (msg.includes('network') || msg.includes('failed to fetch'))
    return 'Could not reach the account service. Check the browser console for details.';
  return raw;
}

export default function AuthModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('login');
  const [account, setAccount] = useState(''); // phone number or email
  const [dial, setDial] = useState<Dial>(guessDial);
  const isEmail = /[a-z@]/i.test(account);   // no country code next to an email
  const [phoneOk, setPhoneOk] = useState(false);
  const [showPw, setShowPw] = useState(false);
  useEffect(() => { phoneSignupOpen().then(setPhoneOk); }, []);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const t = useT();
  function switchTab(k: Tab) { setTab(k); setError(''); setSuccess(''); }

  function emailTyped(): string | null {
    const email = phoneOk || account.includes('@') ? loginEmail(account, dial) : null;
    if (!email) setError(phoneOk ? isEmail ? 'Please enter a valid email address.' : 'Check the number and the country code next to it. For other countries, start the number with + and the country code.' : 'Please enter a valid email address.');
    return email;
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const email = emailTyped();
    if (!email) return;
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      console.error('[AuthModal] Sign-in error:', error);
      setError(friendlyError(error.message));
    }
    // onAuthStateChange in page.tsx closes the modal on success
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const email = emailTyped();
    if (!email) return;
    setLoading(true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: name.trim() } },
    });
    setLoading(false);
    if (error) {
      console.error('[AuthModal] Sign-up error:', error);
      setError(friendlyError(error.message)); return;
    }
    // If email confirmation is disabled the session is created immediately
    if (data.session) {
      // onAuthStateChange fires → modal closes automatically
    } else {
      setSuccess('Check your inbox to confirm your email, then sign in.');
    }
  }

  const inputCls =
    'w-full u-input rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/20 transition-colors';

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="unino-modal rounded-2xl w-full max-w-sm p-6 shadow-2xl" style={{ backgroundColor: 'var(--modal-bg)', border: '1px solid var(--border-md)' }}>
        <div className="flex justify-between items-center mb-5">
          <h2 className="text-base font-bold">
            {tab === 'login' ? t('Sign in to Unino') : t('Create your account')}
          </h2>
          <button onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition-colors">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex gap-1 bg-white/5 rounded-xl p-1 mb-5">
          {(['login', 'signup'] as Tab[]).map(k => (
            <button key={k} onClick={() => switchTab(k)}
              className={`flex-1 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                tab === k ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'
              }`}>
              {k === 'login' ? t('Log in') : t('Sign up')}
            </button>
          ))}
        </div>

        {success ? (
          <div className="text-center py-6">
            <div className="mb-3"><Glyph name="mail" size={32} /></div>
            <p className="text-emerald-400 text-sm leading-relaxed">{t(success)}</p>
            <button onClick={() => switchTab('login')}
              className="mt-4 text-sm text-gray-400 hover:text-white transition-colors underline underline-offset-2">
              {t('Back to log in')}
            </button>
          </div>
        ) : (
          <form onSubmit={tab === 'login' ? handleLogin : handleSignup} className="flex flex-col gap-3">
            {tab === 'signup' && (
              <input type="text" placeholder={t('Your name')} value={name}
                onChange={e => setName(e.target.value)} required autoFocus className={inputCls} />
            )}
            <div className="flex gap-2">
              {phoneOk && !isEmail && (
                <select value={dial} onChange={e => { setDial(e.target.value as Dial); setError(''); }} aria-label={t('Country code')}
                  className={`${inputCls} shrink-0 cursor-pointer`} style={{ width: 'auto', paddingLeft: 10, paddingRight: 6 }}>
                  {DIALS.map(d => <option key={d.code} value={d.code}>{d.label}</option>)}
                </select>
              )}
              <input type="text" inputMode={phoneOk ? 'text' : 'email'} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username"
                placeholder={phoneOk ? t('Phone number or email') : t('Email')} aria-label={phoneOk ? t('Phone number or email') : t('Email')} value={account}
                onChange={e => setAccount(e.target.value)} required autoFocus={tab === 'login'} className={`${inputCls} min-w-0`} />
            </div>
            <div className="relative">
              <input type={showPw ? 'text' : 'password'} placeholder={t('Password')} aria-label={t('Password')} value={password}
                autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                onChange={e => setPassword(e.target.value)} required minLength={6} className={inputCls} style={{ paddingRight: 64 }} />
              <button type="button" onClick={() => setShowPw(v => !v)} className="absolute right-1 inset-y-0 px-3 text-xs" style={{ color: 'var(--t2)' }}>
                {showPw ? t('Hide') : t('Show')}
              </button>
            </div>
            {tab === 'signup' && phoneOk && (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--t3)' }}>
                {t('No code is sent, so keep your password somewhere safe.')}
              </p>
            )}

            {error && (
              <div className="flex items-start gap-2 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2.5">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5 text-red-400 mt-0.5 shrink-0">
                  <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <p className="text-red-400 text-xs leading-snug">{t(error)}</p>
              </div>
            )}

            <button type="submit" disabled={loading}
              className="w-full py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors disabled:opacity-50 mt-1">
              {loading ? (
                <span className="inline-flex items-center gap-2">
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  {tab === 'login' ? t('Signing in…') : t('Creating account…')}
                </span>
              ) : (
                tab === 'login' ? t('Sign in') : t('Create account')
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
