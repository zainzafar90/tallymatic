import { useState } from 'react';
import { Layers, Pencil, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { MasterCreateDrawer } from '../masters/master-create-drawer';
import { useMastersOverview } from '../masters/masters.queries';
import type { EditableMasterRecord } from '../masters/masters.types';
import { BranchesCard } from './branches-card';
import { CompanyProfileCard } from './company-profile-card';

export function SettingsBusinessPanel() {
  const { t } = useTranslation('settings');
  const mastersQuery = useMastersOverview();
  const [unitDrawerOpen, setUnitDrawerOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<EditableMasterRecord | undefined>(undefined);

  const units = mastersQuery.data?.businessUnits ?? [];

  function openAddUnit() {
    setEditingUnit(undefined);
    setUnitDrawerOpen(true);
  }

  return (
    <div className="space-y-6">
      <CompanyProfileCard />
      <BranchesCard />

      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="size-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
                {t('business.divisions.title', { count: units.length })}
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('business.divisions.subtitle')}
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={openAddUnit} disabled={!mastersQuery.data}>
            <Plus className="size-3.5" />
            <span>{t('business.divisions.add')}</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {units.map((u) => (
            <div
              key={u.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 dark:border-white/10"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: u.colorHex }} />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-zinc-950 dark:text-white">{u.name}</p>
                  <p className="font-mono-num text-[11px] text-zinc-500">{t('business.divisions.priority', { code: u.code, rank: u.priorityRank })}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {u.isDefault && <Badge color="emerald">{t('business.default')}</Badge>}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setEditingUnit(u);
                    setUnitDrawerOpen(true);
                  }}
                >
                  <Pencil className="size-3" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {mastersQuery.data && (
        <MasterCreateDrawer
          key={editingUnit?.id ?? (unitDrawerOpen ? 'new-unit' : 'closed')}
          isOpen={unitDrawerOpen}
          entity="units"
          data={mastersQuery.data}
          editRecord={editingUnit}
          onClose={() => {
            setUnitDrawerOpen(false);
            setEditingUnit(undefined);
          }}
        />
      )}
    </div>
  );
}
