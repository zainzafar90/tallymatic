import { useState, type FormEvent } from 'react';
import type { FiscalMode } from '@tallymatic/shared';
import { Building2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { OrganizationProfileDto } from './organization-profile.api';
import { useOrganizationProfile, useUpdateOrganizationProfileMutation } from './organization-profile.queries';
import { apiErrorMessage } from '../../app/api-error-message';

type SettingsKey = ParseKeys<'settings'>;

const FISCAL_BADGE: Record<FiscalMode, { labelKey: SettingsKey; color: 'zinc' | 'amber' | 'emerald' }> = {
  off: { labelKey: 'company.fiscalBadge.off', color: 'zinc' },
  sandbox: { labelKey: 'company.fiscalBadge.sandbox', color: 'amber' },
  live: { labelKey: 'company.fiscalBadge.live', color: 'emerald' },
};

function CompanyProfileForm({ profile }: { profile: OrganizationProfileDto }) {
  const { t } = useTranslation(['settings', 'common']);
  const updateMut = useUpdateOrganizationProfileMutation();
  const [name, setName] = useState(profile.name);
  const [legalName, setLegalName] = useState(profile.legalName);
  const [ntn, setNtn] = useState(profile.ntn);
  const [stn, setStn] = useState(profile.stn);
  const [phone, setPhone] = useState(profile.phone);
  const [email, setEmail] = useState(profile.email);
  const [address, setAddress] = useState(profile.address);
  const [fiscalMode, setFiscalMode] = useState<FiscalMode>(profile.fiscalMode);
  const [fbrPosId, setFbrPosId] = useState(profile.fbrPosId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (updateMut.isPending) {
      return;
    }

    try {
      await updateMut.mutateAsync({
        name: name.trim(),
        legalName: legalName.trim() || null,
        ntn: ntn.trim() || null,
        stn: stn.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        address: address.trim() || null,
        fiscalMode,
        fbrPosId: fbrPosId.trim() || null,
      });
      toast.success(t('company.saved'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  const badge = FISCAL_BADGE[fiscalMode];

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="size-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('company.title')}</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('company.subtitle')}</p>
          </div>
        </div>
        <Badge color={badge.color}>{t(badge.labelKey)}</Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Input label={t('company.displayName')} value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label={t('company.legalName')} value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder={t('company.legalNamePlaceholder')} />
        <Input label={t('common:fields.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92-300-4112233" />
        <Input label="NTN" value={ntn} onChange={(e) => setNtn(e.target.value)} placeholder="4123456-7" />
        <Input label={t('company.strn')} value={stn} onChange={(e) => setStn(e.target.value)} placeholder="3277876123456" />
        <Input label={t('company.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="accounts@shop.pk" />
        <div className="sm:col-span-2">
          <Input label={t('company.address')} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t('company.addressPlaceholder')} />
        </div>
        <Select
          label={t('company.fiscalMode')}
          value={fiscalMode}
          options={[
            { value: 'off', label: t('company.fiscalOptions.off') },
            { value: 'sandbox', label: t('company.fiscalOptions.sandbox') },
            { value: 'live', label: t('company.fiscalOptions.live') },
          ]}
          onChange={(val) => setFiscalMode(val as FiscalMode)}
        />
        {fiscalMode !== 'off' && (
          <Input label={t('company.posId')} value={fbrPosId} onChange={(e) => setFbrPosId(e.target.value)} placeholder="POS-LHR-8841" />
        )}
      </div>

      <div className="mt-4 flex justify-end">
        <Button type="submit" variant="primary" size="sm" disabled={updateMut.isPending}>
          {updateMut.isPending ? t('common:states.saving') : t('company.save')}
        </Button>
      </div>
    </form>
  );
}

export function CompanyProfileCard() {
  const { t } = useTranslation(['settings', 'common']);
  const profileQuery = useOrganizationProfile();

  if (profileQuery.isError) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>{t('company.loadFailed', { message: apiErrorMessage(profileQuery.error) })}</span>
        <Button size="xs" variant="outline" onClick={() => void profileQuery.refetch()}>{t('common:actions.retry')}</Button>
      </div>
    );
  }

  if (profileQuery.isPending || !profileQuery.data) {
    return (
      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-400">
        {t('company.loading')}
      </div>
    );
  }

  return <CompanyProfileForm key={profileQuery.data.id} profile={profileQuery.data} />;
}
