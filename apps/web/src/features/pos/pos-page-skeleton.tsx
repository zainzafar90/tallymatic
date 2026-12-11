import { POS_WORKSTATION_GRID_CLS } from './pos-workstation-grid';

export interface PosPageSkeletonProps {
  label: string;
}

const PULSE = 'animate-pulse rounded-md bg-zinc-950/[0.06] dark:bg-white/[0.07]';
const CARD = 'rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60';
const TILE_COUNT = 8;

function Field() {
  return (
    <div className="space-y-1.5">
      <div className={`${PULSE} h-3 w-20`} />
      <div className={`${PULSE} h-9 w-full rounded-lg`} />
    </div>
  );
}

function CartHeader() {
  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-zinc-950/5 px-4 py-2.5 dark:border-white/10">
        <div className={`${PULSE} h-5 w-32`} />
        <div className={`${PULSE} h-7 w-28 rounded-lg`} />
      </div>
      <div className="grid grid-cols-2 gap-3 border-b border-zinc-950/5 px-4 py-2.5 dark:border-white/10">
        <Field />
        <Field />
      </div>
    </>
  );
}

function WorkstationSkeleton() {
  return (
    <div data-pos-skeleton-layout="workstation" className={`hidden lg:grid ${POS_WORKSTATION_GRID_CLS}`}>
      <div className="flex min-h-0 min-w-0 flex-col gap-3 @container">
        <div className="flex gap-2">
          <div className={`${PULSE} h-9 flex-1 rounded-lg`} />
          <div className={`${PULSE} h-9 w-52 rounded-lg`} />
        </div>
        <div className="grid grid-cols-1 gap-3 pt-2.5 pe-2.5 @lg:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-4">
          {Array.from({ length: TILE_COUNT }, (_, idx) => (
            <div key={idx} className={`${CARD} flex min-h-[94px] flex-col justify-between p-3`}>
              <div className={`${PULSE} h-4 w-3/4`} />
              <div className="flex justify-between">
                <div className={`${PULSE} h-3 w-28`} />
                <div className={`${PULSE} h-4 w-20`} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div data-pos-skeleton-cart="true" className={`${CARD} flex min-h-0 flex-col`}>
        <CartHeader />
        <div className="flex flex-1 items-center justify-center">
          <div className={`${PULSE} h-3 w-48`} />
        </div>
        <div className="space-y-2.5 rounded-b-xl border-t border-zinc-950/10 bg-zinc-50/80 p-3.5 dark:border-white/10 dark:bg-zinc-950/40">
          <div className="grid grid-cols-2 gap-3">
            <Field />
            <Field />
          </div>
          <div className={`${PULSE} h-14 w-full rounded-xl`} />
        </div>
      </div>
    </div>
  );
}

function HandheldSkeleton() {
  return (
    <div data-pos-skeleton-layout="handheld" className="flex flex-col gap-3 lg:hidden">
      <div className={`${PULSE} my-2 h-11 w-full rounded-xl`} />
      <div className={CARD}>
        <CartHeader />
        <div className="flex justify-center py-8">
          <div className={`${PULSE} h-3 w-48`} />
        </div>
        <div className="space-y-2.5 border-t border-zinc-950/10 p-3.5 dark:border-white/10">
          <div className={`${PULSE} h-14 w-full rounded-lg`} />
          <div className={`${PULSE} h-14 w-full rounded-xl`} />
        </div>
      </div>
    </div>
  );
}

export function PosPageSkeleton({ label }: PosPageSkeletonProps) {
  return (
    <div role="status" aria-busy="true" data-skeleton="true" className="flex min-h-0 flex-1 flex-col gap-3">
      <span className="sr-only">{label}</span>
      <div className="flex shrink-0 items-center justify-between gap-2.5 border-b border-zinc-950/5 pb-2.5 dark:border-white/10">
        <div className={`${PULSE} h-6 w-44`} />
        <div className="flex items-center gap-2">
          <div className={`${PULSE} h-8 w-24 rounded-lg`} />
          <div className={`${PULSE} hidden h-8 w-10 rounded-lg lg:block`} />
        </div>
      </div>
      <WorkstationSkeleton />
      <HandheldSkeleton />
    </div>
  );
}
