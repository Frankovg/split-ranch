import type { LucideIcon } from 'lucide-react-native';
import { View } from 'react-native';
import { create } from 'zustand';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';

export type DialogButton = {
  label: string;
  /** `cancel`: outline. `destructive`: red. `default`: the high-contrast primary button. */
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
};

export type DialogOptions = {
  title: string;
  description?: string;
  /** Shown in a round badge above the title, red when any button is destructive. */
  icon?: LucideIcon;
  /**
   * In `Alert.alert` order: cancel first, the main action last. On phones they stack with
   * the last one on top.
   */
  buttons: DialogButton[];
};

const useDialogStore = create<{ dialog: DialogOptions | null }>(() => ({ dialog: null }));

/**
 * Opens the app's own dialog, in place of the platform `Alert.alert`. Any button closes it
 * first, then runs its action; the backdrop, the close icon and the back gesture only close
 * it. A dialog opened while another is up replaces it. Needs `<DialogHost />` in the root layout.
 */
export function showDialog(options: DialogOptions) {
  useDialogStore.setState({ dialog: options });
}

const close = () => useDialogStore.setState({ dialog: null });

/** Renders the dialog opened by `showDialog`; mount it once, in the root layout. */
export function DialogHost() {
  const dialog = useDialogStore((s) => s.dialog);
  if (!dialog) return null;
  const destructive = dialog.buttons.some((b) => b.style === 'destructive');
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader className='items-center'>
          {dialog.icon ? (
            <View
              className={cn(
                'mb-1 size-12 items-center justify-center rounded-full',
                destructive ? 'bg-destructive/15' : 'bg-primary/15',
              )}
            >
              <Icon
                as={dialog.icon}
                size={22}
                className={destructive ? 'text-destructive' : 'text-primary'}
              />
            </View>
          ) : null}
          <DialogTitle className='text-center leading-snug'>{dialog.title}</DialogTitle>
          {dialog.description ? (
            <DialogDescription className='text-center'>{dialog.description}</DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogFooter>
          {dialog.buttons.map((button) => (
            <Button
              key={button.label}
              variant={
                button.style === 'cancel'
                  ? 'outline'
                  : button.style === 'destructive'
                    ? 'destructive'
                    : 'default'
              }
              onPress={() => {
                close();
                button.onPress?.();
              }}
            >
              <Text>{button.label}</Text>
            </Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
