import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Eye, EyeOff, KeyRound, Menu, Search, User } from 'lucide-react';
import { getBreadcrumbForPath } from '@/app/navigation';
import { erpService } from '@/services';
import { useUiStore } from '@/store/uiStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog } from '@/components/ui/dialog';

function getInitials(name) {
  const parts = String(name || 'SA')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'SA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function Header() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const { toggleSidebar, toggleMobileMenu, setPageSearchOpen } = useUiStore();
  const breadcrumb = getBreadcrumbForPath(location.pathname);

  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [profilePassword, setProfilePassword] = useState('');
  const [profileMsg, setProfileMsg] = useState('');
  const [profileErr, setProfileErr] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [pwErr, setPwErr] = useState('');

  const { data: meData } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => erpService.auth.me(),
    staleTime: 60 * 1000,
  });
  const user = meData?.user || null;
  const usernameChanged = username.trim() !== (user?.username || '');

  const profileMutation = useMutation({
    mutationFn: (payload) => erpService.auth.updateProfile(payload),
    onSuccess: (res) => {
      queryClient.setQueryData(['auth', 'me'], { user: res.user });
      setProfileErr('');
      setProfilePassword('');
      setProfileMsg('Profile updated.');
      setTimeout(() => {
        setProfileOpen(false);
        setProfileMsg('');
      }, 600);
    },
    onError: (err) => {
      setProfileMsg('');
      setProfileErr(err?.message || 'Failed to update profile.');
    },
  });

  const passwordMutation = useMutation({
    mutationFn: (payload) => erpService.auth.changePassword(payload),
    onSuccess: () => {
      setPasswordOpen(false);
      queryClient.clear();
      window.location.replace('/login');
    },
    onError: (err) => {
      setPwErr(err?.message || 'Failed to update password.');
    },
  });

  const handleToggle = () => {
    if (window.innerWidth < 768) {
      toggleMobileMenu();
    } else {
      toggleSidebar();
    }
  };

  const openProfile = () => {
    setMenuOpen(false);
    if (!user) return;
    setDisplayName(user.displayName || '');
    setUsername(user.username || '');
    setProfilePassword('');
    setProfileErr('');
    setProfileMsg('');
    setProfileOpen(true);
  };

  const openPassword = () => {
    setMenuOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setPwErr('');
    setPasswordOpen(true);
  };

  const handleProfileSubmit = (e) => {
    e.preventDefault();
    setProfileErr('');
    if (!displayName.trim()) {
      setProfileErr('Display Name is required.');
      return;
    }
    if (!username.trim()) {
      setProfileErr('Username is required.');
      return;
    }
    if (usernameChanged && !profilePassword) {
      setProfileErr('Current password is required to change username.');
      return;
    }
    profileMutation.mutate({
      displayName: displayName.trim(),
      username: username.trim(),
      ...(usernameChanged ? { currentPassword: profilePassword } : {}),
    });
  };

  const handlePasswordSubmit = (e) => {
    e.preventDefault();
    setPwErr('');
    if (!currentPassword) {
      setPwErr('Current password is required.');
      return;
    }
    if (newPassword.length < 8) {
      setPwErr('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwErr('New password and confirmation do not match.');
      return;
    }
    passwordMutation.mutate({ currentPassword, newPassword });
  };

  return (
    <header className="sticky top-0 z-10 h-[60px] bg-[var(--erp-surface)] border-b border-[var(--erp-border)] px-4 md:px-7 flex items-center justify-between gap-3 no-print">
      <div className="flex items-center gap-3 min-w-0">
        <Button
          variant="default"
          size="sm"
          onClick={handleToggle}
          aria-label="Toggle navigation"
          className="px-2"
        >
          <Menu className="h-4 w-4" />
        </Button>
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-[var(--erp-muted)] leading-tight truncate">
            {breadcrumb.parent}
          </div>
          <div className="text-[14px] font-bold text-[var(--erp-ink)] leading-tight truncate">
            {breadcrumb.title}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <Button
          variant="default"
          size="sm"
          onClick={() => setPageSearchOpen(true)}
          aria-label="Find a page"
          className="text-[var(--erp-muted)] font-normal gap-2"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Find a page</span>
          <kbd className="hidden sm:inline-block text-[10px] text-[var(--erp-muted)] border border-[var(--erp-border)] rounded px-1.5 py-0.5 bg-[#f8fafb]">
            Ctrl K
          </kbd>
        </Button>
        <span className="hidden sm:block w-px h-5 bg-[var(--erp-border)]" />

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="User profile menu"
            className="flex items-center gap-2 rounded-[8px] border border-[var(--erp-border)] bg-white px-2.5 py-1.5 hover:bg-[#f8fafb] transition-colors cursor-pointer"
          >
            <span className="h-7 w-7 rounded-full bg-[var(--erp-primary)] text-white text-[11px] font-bold grid place-items-center shrink-0">
              {getInitials(user?.displayName || user?.username)}
            </span>
            <div className="hidden md:block text-left leading-tight">
              <div className="text-[12px] font-semibold text-[var(--erp-ink)] max-w-[140px] truncate">
                {user?.displayName || user?.username || ''}
              </div>
            </div>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--erp-muted)]" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-1.5 w-48 rounded-[8px] border border-[var(--erp-border)] bg-white shadow-lg py-1 z-30">
              <button
                type="button"
                onClick={openProfile}
                className="w-full flex items-center gap-2 px-3 py-2 text-[12px] text-[var(--erp-ink)] hover:bg-[#f8fafb] text-left cursor-pointer"
              >
                <User className="h-3.5 w-3.5 text-[var(--erp-muted)]" />
                My Profile
              </button>
              <button
                type="button"
                onClick={openPassword}
                className="w-full flex items-center gap-2 px-3 py-2 text-[12px] text-[var(--erp-ink)] hover:bg-[#f8fafb] text-left cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5 text-[var(--erp-muted)]" />
                Change Password
              </button>
            </div>
          )}
        </div>
      </div>

      <Dialog
        open={profileOpen}
        onClose={() => {
          setProfilePassword('');
          setProfileOpen(false);
        }}
        title="My Profile"
        subtitle="Update your display name and login username."
      >
        <form onSubmit={handleProfileSubmit} className="space-y-3">
          <div>
            <Label htmlFor="profile-display-name">Display Name</Label>
            <Input
              id="profile-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="profile-username">Username</Label>
            <Input
              id="profile-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              maxLength={120}
              required
            />
          </div>
          {usernameChanged && (
            <div>
              <Label htmlFor="profile-current-password">Current Password</Label>
              <Input
                id="profile-current-password"
                type="password"
                autoComplete="current-password"
                value={profilePassword}
                onChange={(e) => setProfilePassword(e.target.value)}
                maxLength={256}
                required
              />
            </div>
          )}
          {profileErr && <p className="text-[12px] text-red-600">{profileErr}</p>}
          {profileMsg && <p className="text-[12px] text-emerald-700">{profileMsg}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="default"
              onClick={() => {
                setProfilePassword('');
                setProfileOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={profileMutation.isPending}>
              {profileMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="Change Password"
        subtitle="Updating your password invalidates active sessions and requires a fresh login."
      >
        <form onSubmit={handlePasswordSubmit} className="space-y-3">
          <div>
            <Label htmlFor="pw-current">Current Password</Label>
            <Input
              id="pw-current"
              type={showPasswords ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="pw-new">New Password</Label>
            <Input
              id="pw-new"
              type={showPasswords ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="pw-confirm">Confirm New Password</Label>
            <Input
              id="pw-confirm"
              type={showPasswords ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowPasswords((s) => !s)}
            className="inline-flex items-center gap-1.5 text-[12px] text-[var(--erp-muted)] hover:text-[var(--erp-ink)] cursor-pointer"
          >
            {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showPasswords ? 'Hide Password' : 'Show Password'}
          </button>
          {pwErr && <p className="text-[12px] text-red-600">{pwErr}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="default" onClick={() => setPasswordOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={passwordMutation.isPending}>
              {passwordMutation.isPending ? 'Updating...' : 'Update Password'}
            </Button>
          </div>
        </form>
      </Dialog>
    </header>
  );
}
