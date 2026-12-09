import { MessageCircle, Plus, Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { SheetDialog } from '../../components/ui/sheet-dialog';

export interface PostSaveSheetProps {
  open: boolean;
  title: string;
  documentNumber: string;
  whatsappUrl: string;
  onPrint: () => void;
  onNew: () => void;
  onClose: () => void;
}

export function PostSaveSheet({ open, title, documentNumber, whatsappUrl, onPrint, onNew, onClose }: PostSaveSheetProps) {
  const { t } = useTranslation('sales');

  return (
    <SheetDialog isOpen={open} size="md" title={title} subtitle={documentNumber} onClose={onClose}>
      <div className="grid grid-cols-3 gap-2 pt-4">
        <Button type="button" variant="outline" size="md" onClick={onPrint}>
          <Printer className="size-4" /> {t('postSave.print')}
        </Button>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white text-base font-medium text-zinc-950 shadow-2xs hover:bg-zinc-950/[2.5%] sm:h-9 sm:text-sm dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
        >
          <MessageCircle className="size-4" /> {t('postSave.whatsapp')}
        </a>
        <Button type="button" variant="primary" size="md" onClick={onNew}>
          <Plus className="size-4" /> {t('postSave.new')}
        </Button>
      </div>
    </SheetDialog>
  );
}
