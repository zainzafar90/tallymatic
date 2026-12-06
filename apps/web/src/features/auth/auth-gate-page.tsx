import { useState, type FormEvent } from 'react';
import { Building2, LockKeyhole } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import type { SessionResponse } from './auth.api';
import { useOnboardOrgMutation, useSignInMutation, useSignOutMutation, useSignUpMutation } from './auth.queries';

export interface AuthGatePageProps {
  session: SessionResponse | null;
}

export function AuthGatePage({ session }: AuthGatePageProps) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState('');
  const [unitLabel, setUnitLabel] = useState('Division');

  const signInMutation = useSignInMutation();
  const signUpMutation = useSignUpMutation();
  const onboardMutation = useOnboardOrgMutation();
  const signOutMutation = useSignOutMutation();

  const needsOnboarding = Boolean(session?.authenticated && !session.hasOrganization);
  const isBusy = signInMutation.isPending || signUpMutation.isPending || onboardMutation.isPending;

  async function handleAuthSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      if (mode === 'sign-in') {
        await signInMutation.mutateAsync({ email, password });
        toast.success('Signed in');
      } else {
        await signUpMutation.mutateAsync({ name, email, password });
        toast.success('Account created');
      }
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  async function handleOnboardSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      await onboardMutation.mutateAsync({ name: orgName, businessUnitLabel: unitLabel });
      toast.success('Organization provisioned with full 221-account COA');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 py-12 dark:bg-zinc-950">
      <div className="w-full max-w-md rounded-2xl border border-zinc-950/10 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-zinc-900">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-950 text-sm font-bold text-white dark:bg-white dark:text-zinc-950">
            {needsOnboarding ? <Building2 className="size-5" /> : <LockKeyhole className="size-5" />}
          </div>
          <div>
            <h1 className="text-lg/6 font-semibold text-zinc-950 dark:text-white">
              {needsOnboarding ? 'Create Your Business' : 'Tallymatic ERP'}
            </h1>
            <p className="text-xs/5 text-zinc-500 dark:text-zinc-400">
              {needsOnboarding
                ? `Signed in as ${session?.user.email ?? ''}`
                : 'Immutable double-entry ledger & multi-division Khata'}
            </p>
          </div>
        </div>

        {needsOnboarding ? (
          <form onSubmit={(e) => void handleOnboardSubmit(e)} className="mt-6 space-y-4">
            <Input
              id="org-name"
              label="Business Name"
              placeholder="e.g., Al-Noor Solar & Electronics"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              required
            />
            <Input
              id="unit-label"
              label="Business Unit Label"
              placeholder="Division, Department, or Segment"
              value={unitLabel}
              onChange={(e) => setUnitLabel(e.target.value)}
              required
            />
            <div className="flex items-center justify-between gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => void signOutMutation.mutateAsync()}>
                Sign Out
              </Button>
              <Button type="submit" disabled={isBusy}>
                {onboardMutation.isPending ? 'Provisioning COA...' : 'Launch Workspace'}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleAuthSubmit(e)} className="mt-6 space-y-4">
            {mode === 'sign-up' && (
              <Input
                id="auth-name"
                label="Full Name"
                placeholder="Zain Zafar"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            )}
            <Input
              id="auth-email"
              type="email"
              label="Email"
              placeholder="owner@shop.pk"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              id="auth-password"
              type="password"
              label="Password"
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
            />

            <Button type="submit" className="w-full" disabled={isBusy}>
              {mode === 'sign-in' ? 'Sign In' : 'Create Account'}
            </Button>

            <div className="pt-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
              <button
                type="button"
                onClick={() => setMode((prev) => (prev === 'sign-in' ? 'sign-up' : 'sign-in'))}
                className="cursor-pointer font-medium text-zinc-900 underline underline-offset-4 dark:text-white"
              >
                {mode === 'sign-in' ? 'Need a new account? Sign up' : 'Already have an account? Sign in'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
