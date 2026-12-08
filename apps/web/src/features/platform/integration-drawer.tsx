import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';

export interface IntegrationDrawerProps {
  isSubmitting: boolean;
  onSaveIntegration: (payload: Record<string, unknown>) => void;
  onSendMessage: (payload: Record<string, unknown>) => void;
}

export function IntegrationDrawer({ isSubmitting, onSaveIntegration, onSendMessage }: IntegrationDrawerProps) {
  const [mode, setMode] = useState<'integration' | 'message'>('integration');
  const [provider, setProvider] = useState('shopify');
  const [displayName, setDisplayName] = useState('Shopify Storefront');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'email' | 'sms'>('whatsapp');
  const [recipient, setRecipient] = useState('+923001234567');
  const [body, setBody] = useState('Assalam-o-Alaikum, your live Tallymatic customer statement is ready.');

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button size="xs" variant={mode === 'integration' ? 'dark' : 'outline'} onClick={() => setMode('integration')}>
          Configure Connector
        </Button>
        <Button size="xs" variant={mode === 'message' ? 'dark' : 'outline'} onClick={() => setMode('message')}>
          Send Notification
        </Button>
      </div>

      {mode === 'integration' ? (
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Provider</label>
            <Select
              value={provider}
              onChange={(val) => {
                setProvider(val);
                setDisplayName(`${val.replace('_', ' ').toUpperCase()} Connector`);
              }}
              options={[
                { value: 'shopify', label: 'Shopify Store Sync (HMAC Webhook → SO)' },
                { value: 'whatsapp', label: 'WhatsApp Business Cloud API' },
                { value: 'email_smtp', label: 'Email SMTP / Resend' },
                { value: 'sms', label: 'SMS Gateway (Pakistan Local)' },
                { value: 'online_payments', label: 'Online Payments (JazzCash / EasyPaisa / Stripe)' },
              ]}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Display Name</label>
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="mt-1" />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Webhook / API Secret (AES-256 Encrypted)</label>
            <Input type="password" value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} placeholder="Optional 8+ char secret" className="mt-1" />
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
            Save &amp; Enable Connector
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Channel</label>
            <Select
              value={channel}
              onChange={(v) => setChannel(v as 'whatsapp' | 'email' | 'sms')}
              options={[
                { value: 'whatsapp', label: 'WhatsApp' },
                { value: 'email', label: 'Email' },
                { value: 'sms', label: 'SMS' },
              ]}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Recipient</label>
            <Input value={recipient} onChange={(e) => setRecipient(e.target.value)} className="mt-1" />
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Message</label>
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
            Dispatch Message
          </Button>
        </div>
      )}
    </div>
  );
}
