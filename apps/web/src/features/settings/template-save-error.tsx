import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '../../app/api-error-message';
import { isTemplateConflict } from './smart-settings.api';

export function TemplateSaveError({ error }: { error: Error | null }) {
  const { t } = useTranslation('common');

  if (!error) {
    return null;
  }

  return (
    <p role="alert" className="sticky top-0 z-10 mb-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-100">
      {isTemplateConflict(error) ? t('templateConflict') : apiErrorMessage(error)}
    </p>
  );
}
