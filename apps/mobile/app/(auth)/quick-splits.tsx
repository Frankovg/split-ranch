import { QuickListScreen } from '@/features/quick-splits/QuickListScreen';

// Signed-out entry to Quick splits ("Usar Cuentas rápidas sin cuenta"). No tab bar here, so
// the list keeps the bottom inset itself.
export default function QuickSplitsSignedOut() {
  return <QuickListScreen edges={['bottom']} />;
}
