export type PageSkeletonVariant = 'table' | 'dashboard' | 'split' | 'form';

export interface PageSkeletonProps {
  variant?: PageSkeletonVariant;
  label?: string;
}

const PULSE = 'animate-pulse rounded-md bg-zinc-950/[0.06] dark:bg-white/[0.07]';
const CARD = 'rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900';

function SkeletonHeader() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <div className={`${PULSE} h-6 w-48`} />
        <div className={`${PULSE} h-3.5 w-72 max-w-[70vw]`} />
      </div>
      <div className="flex items-center gap-2">
        <div className={`${PULSE} h-9 w-24 rounded-lg`} />
        <div className={`${PULSE} h-9 w-32 rounded-lg`} />
      </div>
    </div>
  );
}

function DashboardSkeletonBody() {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className={`${CARD} space-y-3 p-4`}>
            <div className={`${PULSE} h-3.5 w-24`} />
            <div className={`${PULSE} h-7 w-32`} />
            <div className={`${PULSE} h-3 w-20`} />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className={`${CARD} h-64 space-y-3 p-4`}>
          <div className={`${PULSE} h-4 w-40`} />
          <div className={`${PULSE} h-48 w-full rounded-lg`} />
        </div>
        <div className={`${CARD} h-64 space-y-3 p-4`}>
          <div className={`${PULSE} h-4 w-44`} />
          <div className={`${PULSE} h-48 w-full rounded-lg`} />
        </div>
      </div>
      <div className={`${CARD} space-y-3 p-4`}>
        <div className={`${PULSE} h-4 w-36`} />
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className={`${PULSE} h-10 w-full rounded-lg`} />
        ))}
      </div>
    </>
  );
}

function SplitSkeletonBody() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className={`${CARD} space-y-2.5 p-3 lg:col-span-4`}>
        <div className={`${PULSE} h-9 w-full rounded-lg`} />
        {[0, 1, 2, 3, 4, 5, 6].map((row) => (
          <div key={row} className={`${PULSE} h-14 w-full rounded-lg`} />
        ))}
      </div>
      <div className={`${CARD} space-y-4 p-4 lg:col-span-8`}>
        <div className="grid grid-cols-3 gap-3">
          {[0, 1, 2].map((kpi) => (
            <div key={kpi} className={`${PULSE} h-20 w-full rounded-lg`} />
          ))}
        </div>
        <div className={`${PULSE} h-10 w-full rounded-lg`} />
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div key={row} className={`${PULSE} h-11 w-full rounded-lg`} />
        ))}
      </div>
    </div>
  );
}

function FormSkeletonBody() {
  return (
    <>
      <div className={`${CARD} grid grid-cols-1 gap-3 p-4 sm:grid-cols-3`}>
        {[0, 1, 2, 3, 4, 5].map((field) => (
          <div key={field} className="space-y-1.5">
            <div className={`${PULSE} h-3 w-20`} />
            <div className={`${PULSE} h-9 w-full rounded-lg`} />
          </div>
        ))}
      </div>
      <div className={`${CARD} space-y-3 p-4`}>
        <div className={`${PULSE} h-4 w-32`} />
        {[0, 1, 2, 3].map((line) => (
          <div key={line} className={`${PULSE} h-11 w-full rounded-lg`} />
        ))}
      </div>
      <div className="flex justify-end">
        <div className={`${CARD} h-24 w-full space-y-2 p-4 sm:w-80`}>
          <div className={`${PULSE} h-4 w-32`} />
          <div className={`${PULSE} h-6 w-44`} />
        </div>
      </div>
    </>
  );
}

function TableSkeletonBody() {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className={`${PULSE} h-9 w-56 rounded-lg`} />
        <div className={`${PULSE} h-9 w-28 rounded-lg`} />
        <div className={`${PULSE} h-9 w-28 rounded-lg`} />
      </div>
      <div className={`${CARD} overflow-hidden`}>
        <div className="border-b border-zinc-950/10 bg-zinc-50/80 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
          <div className={`${PULSE} h-4 w-full`} />
        </div>
        <div className="divide-y divide-zinc-950/5 px-4 dark:divide-white/5">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((row) => (
            <div key={row} className="flex items-center gap-4 py-3.5">
              <div className={`${PULSE} h-4 w-24 shrink-0`} />
              <div className={`${PULSE} h-4 flex-1`} />
              <div className={`${PULSE} h-4 w-24 shrink-0`} />
              <div className={`${PULSE} h-4 w-20 shrink-0`} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function PageSkeleton({ variant = 'table', label }: PageSkeletonProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton="true"
      className="min-h-[640px] space-y-4"
    >
      {label && <span className="sr-only">{label}</span>}
      <SkeletonHeader />
      {variant === 'dashboard' && <DashboardSkeletonBody />}
      {variant === 'split' && <SplitSkeletonBody />}
      {variant === 'form' && <FormSkeletonBody />}
      {variant === 'table' && <TableSkeletonBody />}
    </div>
  );
}
