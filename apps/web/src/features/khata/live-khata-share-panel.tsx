import { Copy, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';

export interface LiveKhataSharePanelProps {
  liveKhataToken: string;
  onClose: () => void;
}

export function LiveKhataSharePanel({ liveKhataToken, onClose }: LiveKhataSharePanelProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const sharePath = `/khata/${liveKhataToken}`;
  const fullUrl = `${window.location.origin}${sharePath}`;

  function handleCopy() {
    navigator.clipboard?.writeText(fullUrl);
    toast.success(t('share.copied'));
  }

  return (
    <div className="space-y-4">
      <p className="text-sm/6 text-zinc-600 dark:text-zinc-300">
        {t('share.description')}
      </p>
      <div className="rounded-lg border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 font-mono-num text-xs break-all text-zinc-900 dark:border-white/10 dark:bg-white/5 dark:text-zinc-100">
        {fullUrl}
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onClose}>
          {t('common:actions.close')}
        </Button>
        <Button variant="outline" onClick={handleCopy}>
          <Copy className="size-4" />
          {t('common:actions.copyLink')}
        </Button>
        <a
          href={sharePath}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 sm:py-2"
        >
          <ExternalLink className="size-4" />
          {t('share.openStatement')}
        </a>
      </div>
    </div>
  );
}
