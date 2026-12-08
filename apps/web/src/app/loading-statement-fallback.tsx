import { useTranslation } from 'react-i18next';

export function LoadingStatementFallback() {
  const { t } = useTranslation('nav');

  return (
    <div className="flex min-h-dvh items-center justify-center text-sm text-zinc-500">
      {t('shell.loadingStatement')}
    </div>
  );
}
