import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SECTION_PATHS } from '../../app/section-paths';
import { useShopifyStockAccess } from '../inventory/use-shopify-stock-access';

export interface IntegrationDrawerProps {
  isSubmitting: boolean;
  onSaveIntegration: (payload: Record<string, unknown>) => void;
  onSendMessage: (payload: Record<string, unknown>) => void;
}

export function IntegrationDrawer({ isSubmitting, onSaveIntegration, onSendMessage }: IntegrationDrawerProps) {
  const { t } = useTranslation('platform');
  const canCompare = useShopifyStockAccess();
  const [mode, setMode] = useState<'integration' | 'message'>('integration');
  const [provider, setProvider] = useState('shopify');
  const [displayName, setDisplayName] = useState('Shopify Storefront');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'email' | 'sms'>('whatsapp');
  const [recipient, setRecipient] = useState('+923001234567');
  const [body, setBody] = useState(() => t('integration.defaultMessage'));

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button size="xs" variant={mode === 'integration' ? 'dark' : 'outline'} onClick={() => setMode('integration')}>
          {t('integration.configure')}
        </Button>
        <Button size="xs" variant={mode === 'message' ? 'dark' : 'outline'} onClick={() => setMode('message')}>
          {t('integration.send')}
        </Button>
      </div>

      {mode === 'integration' ? (
        <div className="space-y-3">
          {provider === 'shopify' && canCompare && (
            <a href={SECTION_PATHS.warehouses + '?shopifyStock=1'}
              className="inline-flex text-sm font-medium text-emerald-700 underline underline-offset-2 dark:text-emerald-300">
              {t('integration.stockDifferences')}
            </a>
          )}
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('integration.provider')}</label>
            <Select
              value={provider}
              onChange={(val) => {
                setProvider(val);
                setDisplayName(`${val.replace('_', ' ').toUpperCase()} Connector`);
              }}
              options={[
                { value: 'shopify', label: t('integration.providers.shopify') },
                { value: 'whatsapp', label: t('integration.providers.whatsapp') },
                { value: 'email_smtp', label: t('integration.providers.emailSmtp') },
                { value: 'sms', label: t('integration.providers.sms') },
                { value: 'online_payments', label: t('integration.providers.onlinePayments') },
              ]}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('integration.displayName')}</label>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="mt-1" />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('integration.secret')}</label>
            <Input type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} placeholder={t('integration.secretPlaceholder')} className="mt-1" />
          </div>
          <Button
            variant="primary"
            disabled={isSubmitting}
            className="w-full"
            onClick={() =>
              onSaveIntegration({
                provider,
                displayName,
                enabled: true,
                config: { mode: 'live_ready' },
                webhookSecret: webhookSecret.length >= 8 ? webhookSecret : undefined,
              })
            }
          >
            {t('integration.saveEnable')}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('integration.channel')}</label>
            <Select
              value={channel}
              onChange={(v) => setChannel(v as 'whatsapp' | 'email' | 'sms')}
              options={[
                { value: 'whatsapp', label: t('integration.channels.whatsapp') },
                { value: 'email', label: t('integration.channels.email') },
                { value: 'sms', label: t('integration.channels.sms') },
              ]}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('integration.recipient')}</label>
            <Input dir="ltr" value={recipient} onChange={(e) => setRecipient(e.target.value)} className="mt-1" />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t('integration.message')}</label>
            <textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-950/15 bg-white p-2.5 text-xs dark:border-white/15 dark:bg-zinc-900"
            />
          </div>
          <Button
            variant="primary"
            disabled={isSubmitting}
            className="w-full"
            onClick={() => onSendMessage({ channel, recipient, body })}
          >
            {t('integration.dispatch')}
          </Button>
        </div>
      )}
    </div>
  );
}
