import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  configureIntegrationApi,
  fetchPlatformOverview,
  queueMessageApi,
  runOctalImportApi,
  toggleAddonApi,
  updatePlanApi,
} from './platform.api';

export function usePlatformOverview() {
  return useQuery({
    queryKey: queryKeys.platformOverview,
    queryFn: fetchPlatformOverview,
  });
}

export function usePlatformMutations(
  onDone: (msg: string, keepDrawerOpen?: boolean) => void,
  onErr: (msg: string) => void
) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.platformOverview });
    void qc.invalidateQueries({ queryKey: queryKeys.reportsCatalog });
    invalidateLedgerQueries(qc);
  };

  return {
    updatePlan: useMutation({
      mutationFn: updatePlanApi,
      onSuccess: () => {
        refresh();
        onDone('Subscription plan updated');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    toggleAddon: useMutation({
      mutationFn: toggleAddonApi,
      onSuccess: () => {
        refresh();
        onDone('Add-on entitlement updated');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    saveIntegration: useMutation({
      mutationFn: configureIntegrationApi,
      onSuccess: () => {
        refresh();
        onDone('Integration saved');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    sendMessage: useMutation({
      mutationFn: queueMessageApi,
      onSuccess: () => {
        refresh();
        onDone('Notification dispatched');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    importData: useMutation({
      mutationFn: runOctalImportApi,
      onSuccess: (res) => {
        refresh();
        onDone(
          res.import.dryRun
            ? `Dry-run validated: ${res.import.importedRows}/${res.import.totalRows} ready`
            : `Imported ${res.import.importedRows} rows`,
          res.import.dryRun
        );
      },
      onError: (e: Error) => onErr(e.message),
    }),
  };
}
