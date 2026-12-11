import ExternalLink from 'lucide-react-native/icons/external-link';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import Sheet from 'lucide-react-native/icons/sheet';
import Unlink from 'lucide-react-native/icons/unlink';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Linking } from 'react-native';
import { toast } from 'sonner-native';
import { showDialog } from '@/components/AppDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { currentMoneyLocale } from '@/i18n';
import { apiErrorCode, errorMessage } from '@/lib/api';
import { requestDriveAccessToken, SignInCancelledError } from '@/features/auth/google';
import { useAppColorScheme } from '@/theme/ThemeSync';
import { tokenColor } from '@/theme/tokens';
import { useAppConfig, useConnectSheets, useDisconnectSheets, useSyncSheets } from './api';
import { memberName } from './components';
import { instantLabel } from './dates';
import type { Group } from './types';

type Sheets = NonNullable<Group['sheets']>;

/**
 * The group's Google spreadsheet (docs/06): connect it (any member), open it, update it now,
 * disconnect it (its owner or the admin). Hidden while the server has no Google credentials
 * and the group has no spreadsheet.
 */
export function SheetsCard({ group }: { group: Group }) {
  const { t } = useTranslation();
  const enabled = useAppConfig().data?.features.sheets ?? false;
  const connect = useConnectSheets(group.id);
  const sync = useSyncSheets(group.id);
  const disconnect = useDisconnectSheets(group.id);
  const [connecting, setConnecting] = useState(false);
  const sheets = group.sheets;
  if (!enabled && sheets === null) return null;

  const connectError = (error: unknown) => {
    const code = apiErrorCode(error);
    if (code === 'google_account_mismatch') return t('sheets.accountMismatch');
    if (code === 'sheets_connected') return t('sheets.alreadyConnected');
    return errorMessage(t, error, t('sheets.connectFailed'));
  };

  const runConnect = async () => {
    setConnecting(true);
    try {
      const token = await requestDriveAccessToken();
      await connect.mutateAsync(token);
      toast.success(t('sheets.connected'));
    } catch (error) {
      if (error instanceof SignInCancelledError) return;
      console.warn('Connecting Google Sheets failed', error);
      toast.error(connectError(error));
    } finally {
      setConnecting(false);
    }
  };

  // Members see each other's Google email as editors of the file: said before Google's consent.
  // Kept on the platform Alert: Google's consent screen opens right after it closes.
  const onConnect = () =>
    Alert.alert(t('sheets.connectTitle'), t('sheets.connectBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('sheets.connect'), onPress: () => void runConnect() },
    ]);

  const onSync = () =>
    sync.mutate(undefined, {
      onSuccess: (status) =>
        status.error === null || status.error === 'share_failed'
          ? toast.success(t('sheets.updated'))
          : toast.error(t(`sheets.error_${status.error}`)),
      onError: (error) =>
        toast.error(
          apiErrorCode(error) === 'sheets_sync_running'
            ? t('sheets.syncRunning')
            : errorMessage(t, error, t('sheets.syncFailed')),
        ),
    });

  const onDisconnect = () =>
    showDialog({
      icon: Unlink,
      title: t('sheets.disconnectTitle'),
      description: t('sheets.disconnectBody'),
      buttons: [
        { label: t('common.cancel'), style: 'cancel' },
        {
          label: t('sheets.disconnect'),
          style: 'destructive',
          onPress: () =>
            disconnect.mutate(undefined, {
              onError: (error) => toast.error(errorMessage(t, error, t('common.error'))),
            }),
        },
      ],
    });

  const onOpen = (url: string) =>
    void Linking.openURL(url).catch((error: unknown) =>
      console.warn('Could not open the spreadsheet', error),
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('sheets.title')}</CardTitle>
        <CardDescription>
          {sheets === null ? t('sheets.hint') : <SheetsStatus group={group} sheets={sheets} />}
        </CardDescription>
      </CardHeader>
      <CardContent className='gap-3'>
        {sheets === null ? (
          <ConnectButton connecting={connecting} label={t('sheets.connect')} onPress={onConnect} />
        ) : (
          <>
            <Button variant='outline' onPress={() => onOpen(sheets.spreadsheet_url)}>
              <Icon as={ExternalLink} size={18} />
              <Text>{t('sheets.open')}</Text>
            </Button>
            {sheets.error === 'access_lost' ? (
              <ConnectButton
                connecting={connecting}
                label={t('sheets.reconnect')}
                onPress={onConnect}
              />
            ) : (
              <Button variant='outline' disabled={sync.isPending} onPress={onSync}>
                <Icon as={RefreshCw} size={18} />
                <Text>{t('sheets.update')}</Text>
              </Button>
            )}
            {group.my_role === 'admin' || sheets.owner_member_id === group.my_member_id ? (
              <Button variant='ghost' disabled={disconnect.isPending} onPress={onDisconnect}>
                <Icon as={Unlink} size={18} className='text-destructive' />
                <Text className='text-destructive'>{t('sheets.disconnect')}</Text>
              </Button>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Creating and filling the file takes a few seconds: say so instead of a silent, disabled button. */
function ConnectButton({
  connecting,
  label,
  onPress,
}: {
  connecting: boolean;
  label: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const scheme = useAppColorScheme();
  return (
    <Button disabled={connecting} onPress={onPress}>
      {connecting ? (
        <ActivityIndicator size='small' color={tokenColor(scheme, 'primary-foreground')} />
      ) : (
        <Icon as={Sheet} size={18} className='text-primary-foreground' />
      )}
      <Text>{connecting ? t('sheets.connecting') : label}</Text>
    </Button>
  );
}

function SheetsStatus({ group, sheets }: { group: Group; sheets: Sheets }) {
  const { t } = useTranslation();
  const owner = sheets.owner_member_id ? memberName(group, sheets.owner_member_id, t) : null;
  const synced = sheets.synced_at
    ? t('sheets.syncedAt', {
        time: instantLabel(sheets.synced_at, currentMoneyLocale(), group.timezone),
      })
    : t('sheets.neverSynced');
  return (
    <>
      {owner ? `${t('sheets.owner', { name: owner })} ` : ''}
      {synced}
      {sheets.error ? (
        <Text className='text-sm text-destructive'>{`\n${t(`sheets.error_${sheets.error}`)}`}</Text>
      ) : null}
    </>
  );
}
