import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  configureIntegrationApi,
  fetchPlatformOverview,
  queueMessageApi,
  runOctalImportApi,
  toggleAddonApi,
  updatePlanApi,
} from './platform.api';
import { apiErrorMessage } from '../../app/api-error-message';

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
  const { t } = useTranslation('platform');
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
        onDone(t('toast.planUpdated'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    toggleAddon: useMutation({
      mutationFn: toggleAddonApi,
      onSuccess: () => {
        refresh();
        onDone(t('toast.addonUpdated'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    saveIntegration: useMutation({
      mutationFn: configureIntegrationApi,
      onSuccess: () => {
        refresh();
        onDone(t('toast.integrationSaved'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    sendMessage: useMutation({
      mutationFn: queueMessageApi,
      onSuccess: () => {
        refresh();
        onDone(t('toast.messageSent'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    importData: useMutation({
      mutationFn: runOctalImportApi,
      onSuccess: (res) => {
        refresh();
        onDone(
          res.import.dryRun
            ? t('toast.dryRun', { imported: res.import.importedRows, total: res.import.totalRows })
            : t('toast.imported', { count: res.import.importedRows }),
          res.import.dryRun
        );
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
  };
}
