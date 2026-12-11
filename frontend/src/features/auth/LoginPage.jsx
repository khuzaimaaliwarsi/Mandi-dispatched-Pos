import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Box, BarChart3, Eye, EyeOff, LockKeyhole, Truck, UserRound } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { ErpIcon } from '@/components/shared/ErpIcon';
import heroImage from '@/assets/mandi-login-hero.webp';
import './login.css';

const DEFAULT_NAME = 'Mandi Dispatch ERP';

export function LoginPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [failedLogo, setFailedLogo] = useState(null);
  const { data: branding, isLoading: brandingLoading } = useQuery({
    queryKey: ['auth', 'branding'],
    queryFn: () => erpService.auth.getBranding(),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    retry: false,
  });
  const name = DEFAULT_NAME;
  const logo = branding?.logo || '';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (pending) return;
    setError('');
    setPending(true);
    try {
      const data = await erpService.auth.login({ username, password, rememberMe });
      if (!data?.user) throw new Error('Unable to verify authenticated user.');
      navigate('/', { replace: true });
      queryClient.setQueryData(['auth', 'me'], data);
    } catch (err) {
      setError(err?.message || 'Unable to sign in.');
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="mandi-login">
      <div className="mandi-login-layout">
        <section className="mandi-login-hero" aria-label="About the workspace">
          <div className="mandi-login-intro">
            <h2>{name}</h2>
            <p>Manage mandi operations, dispatches,<br className="mandi-login-desktop-break" /> and logistics — all in one place.</p>
            <span className="mandi-login-accent" aria-hidden="true" />
          </div>
          <img className="mandi-login-scene" src={heroImage} alt="" aria-hidden="true" />
          <div className="mandi-login-features">
            <div><span><Box aria-hidden="true" /></span><b>Mandi<br />Management</b></div>
            <div><span><Truck aria-hidden="true" /></span><b>Dispatch<br />&amp; Logistics</b></div>
            <div><span><BarChart3 aria-hidden="true" /></span><b>Operations<br />&amp; Reports</b></div>
          </div>
        </section>
        <section className="mandi-login-card" aria-labelledby="login-title">
          <header className="mandi-login-heading">
            <div className={`mandi-login-logo${logo && failedLogo !== logo ? ' has-image' : ''}`}>
              {!brandingLoading && (logo && failedLogo !== logo ? (
                <img src={logo} alt={`${name} logo`} onError={() => setFailedLogo(logo)} />
              ) : <ErpIcon name="fi-rr-truck-side" className="text-[38px]" />)}
            </div>
            <h1 id="login-title">{name}</h1>
            <p>Sign in to continue to your workspace.</p>
          </header>
          <form onSubmit={handleSubmit} className="mandi-login-form">
            <div className="mandi-login-field">
              <label htmlFor="login-username">Username</label>
              <div className="mandi-login-input-wrap">
                <UserRound className="mandi-login-input-icon" aria-hidden="true" />
                <input id="login-username" name="username" value={username} onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username" placeholder="Enter your username" maxLength={120} required />
              </div>
            </div>
            <div className="mandi-login-field">
              <label htmlFor="login-password">Password</label>
              <div className="mandi-login-input-wrap">
                <LockKeyhole className="mandi-login-input-icon" aria-hidden="true" />
                <input id="login-password" name="password" type={showPassword ? 'text' : 'password'} value={password}
                  onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="Enter your password" maxLength={256} required />
                <button type="button" className="mandi-login-password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((visible) => !visible)}>
                  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </button>
              </div>
            </div>
            <label className="mandi-login-remember">
              <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
              <span>Remember me</span>
            </label>
            {error && <div className="mandi-login-error" role="alert">{error}</div>}
            <button type="submit" className="mandi-login-submit" disabled={pending}>
              {pending ? 'Signing in...' : 'Sign In'} {!pending && <ArrowRight aria-hidden="true" />}
            </button>
          </form>
          <footer className="mandi-login-footer">Powered by <strong>iSysware</strong></footer>
        </section>
      </div>
    </main>
  );
}
