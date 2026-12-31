import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { erpService } from '@/services';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function TripEditUnlockDialog({ open, onOpenChange, tripCode, onUnlocked }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleClose = (nextOpen) => {
    if (!nextOpen) {
      setError('');
      setPassword('');
      setShowPassword(false);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const trimmed = username.trim();
    if (!trimmed || !password) {
      setError('Enter your login username/email and password.');
      return;
    }
    setBusy(true);
    try {
      const res = await erpService.auth.verifyCredentials({ username: trimmed, password });
      const creds = { username: trimmed, password, user: res.user };
      setPassword('');
      onOpenChange(false);
      onUnlocked(creds);
    } catch (err) {
      setError(err?.message || 'Invalid username/email or password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleClose}
      title={`Unlock Trip Edit${tripCode ? ` — ${tripCode}` : ''}`}
      subtitle="Enter your username/email and password to edit."
      className="max-w-[440px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <Label htmlFor="trip-unlock-username">Username or Email</Label>
          <Input
            id="trip-unlock-username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Enter login username or email"
            disabled={busy}
          />
        </div>
        <div>
          <Label htmlFor="trip-unlock-password">Password</Label>
          <div className="relative">
            <Input
              id="trip-unlock-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter login password"
              disabled={busy}
              className="pr-9"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--erp-muted)] hover:text-[var(--erp-ink)]"
              tabIndex={-1}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {error && (
          <div role="alert" className="text-[12px] text-[var(--erp-danger)]">
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => handleClose(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Verifying...' : 'Unlock Edit'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
