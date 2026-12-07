import { useState, type FormEvent } from 'react';
import type { FiscalMode } from '@tallymatic/shared';
import { Building2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { OrganizationProfileDto } from './organization-profile.api';
import { useOrganizationProfile, useUpdateOrganizationProfileMutation } from './organization-profile.queries';

const FISCAL_BADGE: Record<FiscalMode, { label: string; color: 'zinc' | 'amber' | 'emerald' }> = {
  off: { label: 'FBR Fiscal: Off', color: 'zinc' },
  sandbox: { label: 'FBR Fiscal: Sandbox', color: 'amber' },
  live: { label: 'FBR Fiscal: Live', color: 'emerald' },
};

function CompanyProfileForm({ profile }: { profile: OrganizationProfileDto }) {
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
      toast.success('Company profile and fiscal settings saved');
    } catch (err) {
      toast.error((err as Error).message);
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
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Company Profile, Letterhead &amp; FBR Fiscal Mode</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Printed on every PDF invoice, receipt, and statement; controls live FBR fiscal status.</p>
          </div>
        </div>
        <Badge color={badge.color}>{badge.label}</Badge>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Input label="Display Business Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label="Registered Legal Name" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Pvt Ltd / Traders" />
        <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92-300-4112233" />
        <Input label="NTN" value={ntn} onChange={(e) => setNtn(e.target.value)} placeholder="4123456-7" />
        <Input label="STRN / Sales Tax #" value={stn} onChange={(e) => setStn(e.target.value)} placeholder="3277876123456" />
        <Input label="Business Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="accounts@shop.pk" />
        <div className="sm:col-span-2">
          <Input label="Shop / Office Address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Shop #, Hall Road, Lahore" />
        </div>
        <Select
          label="FBR Digital Invoicing Mode"
          value={fiscalMode}
          options={[
            { value: 'off', label: 'Off (Standard Accounting)' },
            { value: 'sandbox', label: 'Sandbox (FBR PRAL Testing)' },
            { value: 'live', label: 'Live (Production FBR POS/IRIS)' },
          ]}
          onChange={(val) => setFiscalMode(val as FiscalMode)}
        />
        {fiscalMode !== 'off' && (
          <Input label="FBR POS / Device ID" value={fbrPosId} onChange={(e) => setFbrPosId(e.target.value)} placeholder="POS-LHR-8841" />
        )}
      </div>

      <div className="mt-4 flex justify-end">
        <Button type="submit" variant="primary" size="sm" disabled={updateMut.isPending}>
          {updateMut.isPending ? 'Saving...' : 'Save Company Profile'}
        </Button>
      </div>
    </form>
  );
}

export function CompanyProfileCard() {
  const profileQuery = useOrganizationProfile();

  if (profileQuery.isError) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load company profile: {(profileQuery.error as Error).message}</span>
        <Button size="xs" variant="outline" onClick={() => void profileQuery.refetch()}>Retry</Button>
      </div>
    );
  }

  if (profileQuery.isPending || !profileQuery.data) {
    return (
      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-400">
        Loading company profile...
      </div>
    );
  }

  return <CompanyProfileForm key={profileQuery.data.id} profile={profileQuery.data} />;
}
