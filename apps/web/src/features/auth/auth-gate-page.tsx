import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { BrandMark } from '../../components/ui/brand-mark';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { changeAppLocale, localeFromI18nCode } from '../../i18n';
import { SHOP_TYPES, type ShopType } from '@tallymatic/shared';
import type { SessionResponse } from './auth.api';
import { useOnboardOrgMutation, useSignInMutation, useSignOutMutation, useSignUpMutation } from './auth.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface AuthGatePageProps {
  session: SessionResponse | null;
}

export function AuthGatePage({ session }: AuthGatePageProps) {
  const { t, i18n } = useTranslation(['auth', 'common']);
  const language = localeFromI18nCode(i18n.language);
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState('');
  const [shopType, setShopType] = useState<ShopType | ''>('');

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
        toast.success(t('toast.signedIn'));
      } else {
        await signUpMutation.mutateAsync({ name, email, password });
        toast.success(t('toast.accountCreated'));
      }
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  async function handleOnboardSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      await onboardMutation.mutateAsync({ name: orgName, locale: language, shopType: shopType || 'other' });
      toast.success(t('toast.workspaceCreated'));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-50 px-4 py-12 dark:bg-zinc-950">
      <div className="w-full max-w-md rounded-2xl border border-zinc-950/10 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-zinc-900">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10 shrink-0" />
          <div>
            <h1 className="text-lg/6 font-semibold text-zinc-950 dark:text-white">
              {needsOnboarding ? t('onboarding.title') : t('title')}
            </h1>
            <p className="text-xs/5 text-zinc-500 dark:text-zinc-400">
              {needsOnboarding
                ? t('onboarding.signedInAs', { email: `\u2066${session?.user.email ?? ''}\u2069` })
                : t('tagline')}
            </p>
          </div>
        </div>

        {needsOnboarding ? (
          <form onSubmit={(e) => void handleOnboardSubmit(e)} className="mt-6 space-y-4">
            <Input
              id="org-name"
              label={t('onboarding.businessName')}
              placeholder={t('onboarding.businessNamePlaceholder')}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              required
            />
            <Select
              label={t('onboarding.language')}
              value={language}
              onChange={(next) => void changeAppLocale(next === 'roman' ? 'roman' : 'en')}
              options={[
                { value: 'en', label: t('onboarding.languages.en') },
                { value: 'roman', label: t('onboarding.languages.roman') },
              ]}
            />
            <Select
              label={t('onboarding.shopType')}
              placeholder={t('onboarding.shopTypePlaceholder')}
              value={shopType}
              onChange={(next) => setShopType(SHOP_TYPES.find((s) => s === next) ?? '')}
              options={[
                { value: 'retail', label: t('onboarding.shopTypes.retail') },
                { value: 'wholesale', label: t('onboarding.shopTypes.wholesale') },
                { value: 'mobile_electronics', label: t('onboarding.shopTypes.mobile_electronics') },
                { value: 'manufacturer', label: t('onboarding.shopTypes.manufacturer') },
                { value: 'other', label: t('onboarding.shopTypes.other') },
              ]}
            />
            <div className="flex items-center justify-between gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => void signOutMutation.mutateAsync()}>
                {t('actions.signOut')}
              </Button>
              <Button type="submit" disabled={isBusy || !shopType}>
                {onboardMutation.isPending ? t('onboarding.launching') : t('onboarding.launch')}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleAuthSubmit(e)} className="mt-6 space-y-4">
            {mode === 'sign-up' && (
              <Input
                id="auth-name"
                label={t('fields.fullName')}
                placeholder={t('fields.fullNamePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            )}
            <Input
              id="auth-email"
              type="email"
              label={t('common:fields.email')}
              placeholder={t('fields.emailPlaceholder')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              id="auth-password"
              type="password"
              label={t('fields.password')}
              placeholder={t('fields.passwordPlaceholder')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
            />

            <Button type="submit" className="w-full" disabled={isBusy}>
              {mode === 'sign-in' ? t('actions.signIn') : t('actions.createAccount')}
            </Button>

            <div className="pt-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
              <button
                type="button"
                onClick={() => setMode((prev) => (prev === 'sign-in' ? 'sign-up' : 'sign-in'))}
                className="cursor-pointer font-medium text-zinc-900 underline underline-offset-4 dark:text-white"
              >
                {mode === 'sign-in' ? t('toggle.toSignUp') : t('toggle.toSignIn')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
