'use client';

import React, { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { fetchApi } from '../lib/api';
import {
  X,
  User,
  AtSign,
  Lock,
  Eye,
  EyeOff,
  KeyRound,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  Sparkles,
} from 'lucide-react';

type AuthView = 'login' | 'signup' | 'recovery_codes' | 'forgot_password';

export default function AuthModal() {
  const { isAuthModalOpen, closeAuthModal, loginWithToken } = useAuth();
  const { t } = useI18n();

  const [view, setView] = useState<AuthView>('login');

  // Signup state
  const [fullName, setFullName] = useState('');
  const [signupUsername, setSignupUsername] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('');
  const [showSignupPass, setShowSignupPass] = useState(false);

  // Username live check
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(null);
  const [usernameMsg, setUsernameMsg] = useState<string | null>(null);

  // Login state
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPass, setShowLoginPass] = useState(false);

  // Recovery codes state (shown once after signup)
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [savedCodesChecked, setSavedCodesChecked] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Forgot password state
  const [recoverUsername, setRecoverUsername] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverNewPassword, setRecoverNewPassword] = useState('');
  const [recoverConfirmPassword, setRecoverConfirmPassword] = useState('');
  const [showRecoverPass, setShowRecoverPass] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Live debounced username availability check
  useEffect(() => {
    const clean = signupUsername.trim().toLowerCase();
    if (!clean) {
      setUsernameAvailable(null);
      setUsernameMsg(null);
      return;
    }
    if (!/^[a-z0-9_]{3,20}$/.test(clean)) {
      setUsernameAvailable(false);
      setUsernameMsg('৩-২০ অক্ষর: শুধু a-z, 0-9 এবং _ ব্যবহার করুন (3-20 chars: a-z, 0-9, _)');
      return;
    }

    let cancelled = false;
    setCheckingUsername(true);
    setUsernameMsg('যাচাই করা হচ্ছে...');

    const timer = setTimeout(async () => {
      const res = await fetchApi<{ available: boolean; message?: string }>(
        `/auth/username-available?u=${encodeURIComponent(clean)}`,
      );
      if (cancelled) return;
      setCheckingUsername(false);
      if (res.success && res.data) {
        setUsernameAvailable(res.data.available);
        setUsernameMsg(res.data.message || null);
      } else {
        setUsernameAvailable(null);
        setUsernameMsg(null);
      }
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [signupUsername]);

  if (!isAuthModalOpen) return null;

  const resetAll = () => {
    setView('login');
    setFullName('');
    setSignupUsername('');
    setSignupPassword('');
    setSignupConfirmPassword('');
    setLoginUsername('');
    setLoginPassword('');
    setRecoverUsername('');
    setRecoverCode('');
    setRecoverNewPassword('');
    setRecoverConfirmPassword('');
    setRecoveryCodes([]);
    setSavedCodesChecked(false);
    setCopiedCodes(false);
    setError(null);
    setSuccessMsg(null);
  };

  const handleClose = () => {
    if (view === 'recovery_codes' && !savedCodesChecked) return;
    resetAll();
    closeAuthModal();
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (fullName.trim().length < 2) {
      setError('পুরো নাম কমপক্ষে ২ অক্ষরের হতে হবে (Full name must be at least 2 characters)');
      return;
    }
    if (!/^[a-z0-9_]{3,20}$/.test(signupUsername.trim().toLowerCase())) {
      setError('সঠিক ইউজারনেম দিন: ৩-২০ অক্ষর, শুধু a-z, 0-9 এবং _');
      return;
    }
    if (signupPassword.length < 8) {
      setError('পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে (Password must be at least 8 characters)');
      return;
    }
    if (signupPassword !== signupConfirmPassword) {
      setError('দুটি পাসওয়ার্ড মেলেনি (Passwords do not match)');
      return;
    }

    setLoading(true);
    const res = await fetchApi<{
      accessToken: string;
      user: any;
      recovery_codes?: string[];
    }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        full_name: fullName.trim(),
        username: signupUsername.trim().toLowerCase(),
        password: signupPassword,
      }),
    });
    setLoading(false);

    if (res.success && res.data) {
      loginWithToken(res.data.accessToken, res.data.user);
      setRecoveryCodes(res.data.recovery_codes || []);
      setSavedCodesChecked(false);
      setCopiedCodes(false);
      setView('recovery_codes');
    } else {
      setError(res.error?.message || 'অ্যাকাউন্ট তৈরি করা যায়নি (Signup failed)');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (loginUsername.trim().length < 3 || !loginPassword) {
      setError('ইউজারনেম এবং পাসওয়ার্ড লিখুন (Enter username and password)');
      return;
    }

    setLoading(true);
    const res = await fetchApi<{ accessToken: string; user: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: loginUsername.trim().toLowerCase(),
        password: loginPassword,
      }),
    });
    setLoading(false);

    if (res.success && res.data) {
      loginWithToken(res.data.accessToken, res.data.user);
      resetAll();
      closeAuthModal();
    } else {
      setError(res.error?.message || 'ভুল ইউজারনেম অথবা পাসওয়ার্ড (Invalid username or password)');
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (recoverUsername.trim().length < 3 || recoverCode.trim().length < 6) {
      setError('সঠিক ইউজারনেম এবং রিকভারি কোড দিন (Enter username and recovery code)');
      return;
    }
    if (recoverNewPassword.length < 8) {
      setError('নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে (New password must be at least 8 characters)');
      return;
    }
    if (recoverNewPassword !== recoverConfirmPassword) {
      setError('দুটি পাসওয়ার্ড মেলেনি (Passwords do not match)');
      return;
    }

    setLoading(true);
    const res = await fetchApi<{ success: boolean; message?: string }>('/auth/recover', {
      method: 'POST',
      body: JSON.stringify({
        username: recoverUsername.trim().toLowerCase(),
        recovery_code: recoverCode.trim(),
        new_password: recoverNewPassword,
      }),
    });
    setLoading(false);

    if (res.success) {
      setLoginUsername(recoverUsername.trim().toLowerCase());
      setLoginPassword('');
      setRecoverCode('');
      setRecoverNewPassword('');
      setRecoverConfirmPassword('');
      setSuccessMsg(
        'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে! নতুন পাসওয়ার্ড দিয়ে লগইন করুন। (Password reset successful!)',
      );
      setView('login');
    } else {
      setError(res.error?.message || 'রিকভারি ব্যর্থ হয়েছে (Invalid username or recovery code)');
    }
  };

  const handleCopyCodes = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      setCopiedCodes(true);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-gray-100 overflow-hidden relative">
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-600 to-green-700 px-6 py-5 text-white flex items-center justify-between">
          <div>
            <h3 className="text-xl font-bold flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-yellow-300" />
              {view === 'recovery_codes'
                ? t('auth.recovery_title')
                : view === 'forgot_password'
                ? t('auth.forgot_password_title')
                : view === 'signup'
                ? t('auth.signup_title')
                : t('auth.login_title')}
            </h3>
            <p className="text-xs text-emerald-100 mt-1">
              {view === 'recovery_codes'
                ? t('auth.recovery_subtitle')
                : t('auth.auth_subtitle')}
            </p>
          </div>
          {!(view === 'recovery_codes' && !savedCodesChecked) && (
            <button
              onClick={handleClose}
              className="text-white/80 hover:text-white p-1 rounded-full hover:bg-white/10 transition"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 max-h-[80vh] overflow-y-auto">
          {(view === 'login' || view === 'signup') && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-xl mb-5">
              <button
                type="button"
                onClick={() => {
                  setView('login');
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`py-2 text-sm font-semibold rounded-lg transition ${
                  view === 'login'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {t('auth.login_tab')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setView('signup');
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`py-2 text-sm font-semibold rounded-lg transition ${
                  view === 'signup'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {t('auth.signup_tab')}
              </button>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 p-3 bg-emerald-50 text-emerald-800 text-sm rounded-xl flex items-center gap-2 border border-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 bg-red-50 text-red-700 text-sm rounded-xl flex items-center gap-2 border border-red-200">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {view === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.username')}
                </label>
                <div className="relative">
                  <AtSign className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={loginUsername}
                    onChange={(e) => setLoginUsername(e.target.value)}
                    placeholder="tanvir_books"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showLoginPass ? 'text' : 'password'}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPass(!showLoginPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                    aria-label="Toggle password visibility"
                  >
                    {showLoginPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setRecoverUsername(loginUsername);
                    setError(null);
                    setSuccessMsg(null);
                    setView('forgot_password');
                  }}
                  className="text-xs font-medium text-emerald-700 hover:underline"
                >
                  {t('auth.forgot_password')}
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow-md transition disabled:opacity-50"
              >
                {loading ? '...' : t('auth.login_button')}
              </button>
            </form>
          )}

          {view === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.name')}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="তানভীর আহমেদ"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.username')}
                </label>
                <div className="relative">
                  <AtSign className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={signupUsername}
                    onChange={(e) => setSignupUsername(e.target.value)}
                    placeholder="tanvir_books"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                </div>
                {usernameMsg && (
                  <p
                    className={`text-xs mt-1 ${
                      usernameAvailable === true
                        ? 'text-emerald-600'
                        : usernameAvailable === false
                        ? 'text-red-600'
                        : 'text-gray-500'
                    }`}
                  >
                    {checkingUsername ? 'যাচাই করা হচ্ছে...' : usernameMsg}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showSignupPass ? 'text' : 'password'}
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPass(!showSignupPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                    aria-label="Toggle password visibility"
                  >
                    {showSignupPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.confirm_password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showSignupPass ? 'text' : 'password'}
                    value={signupConfirmPassword}
                    onChange={(e) => setSignupConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || usernameAvailable === false || checkingUsername}
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow-md transition disabled:opacity-50"
              >
                {loading ? '...' : t('auth.create_account')}
              </button>
            </form>
          )}

          {view === 'recovery_codes' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 p-3 bg-gray-50 rounded-xl border border-gray-200">
                {recoveryCodes.map((code) => (
                  <div
                    key={code}
                    className="bg-white border border-gray-200 rounded-lg py-2 px-3 text-center font-mono font-bold text-sm tracking-wider text-gray-900"
                  >
                    {code}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleCopyCodes}
                className="w-full py-2.5 px-4 border border-emerald-600 text-emerald-700 hover:bg-emerald-50 font-semibold rounded-xl transition flex items-center justify-center gap-2 text-sm"
              >
                {copiedCodes ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedCodes ? t('auth.codes_copied') : t('auth.copy_codes')}
              </button>

              <label className="flex items-start gap-2.5 text-sm text-gray-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={savedCodesChecked}
                  onChange={(e) => setSavedCodesChecked(e.target.checked)}
                  className="mt-1 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>{t('auth.saved_codes_confirm')}</span>
              </label>

              <button
                type="button"
                disabled={!savedCodesChecked}
                onClick={handleClose}
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow-md transition disabled:opacity-40"
              >
                {t('auth.continue')}
              </button>
            </div>
          )}

          {view === 'forgot_password' && (
            <form onSubmit={handleRecover} className="space-y-3.5">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.username')}
                </label>
                <div className="relative">
                  <AtSign className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={recoverUsername}
                    onChange={(e) => setRecoverUsername(e.target.value)}
                    placeholder="tanvir_books"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.recovery_code')}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={recoverCode}
                    onChange={(e) => setRecoverCode(e.target.value.toUpperCase())}
                    placeholder="ABCD-2345"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900 font-mono"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.new_password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showRecoverPass ? 'text' : 'password'}
                    value={recoverNewPassword}
                    onChange={(e) => setRecoverNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowRecoverPass(!showRecoverPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                  >
                    {showRecoverPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t('auth.confirm_password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showRecoverPass ? 'text' : 'password'}
                    value={recoverConfirmPassword}
                    onChange={(e) => setRecoverConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-gray-900"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl shadow-md transition disabled:opacity-50"
              >
                {loading ? '...' : t('auth.reset_password_button')}
              </button>

              <button
                type="button"
                onClick={() => {
                  setView('login');
                  setError(null);
                }}
                className="w-full text-center text-xs text-gray-500 hover:text-gray-800 pt-1"
              >
                ← {t('auth.back_to_login')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
