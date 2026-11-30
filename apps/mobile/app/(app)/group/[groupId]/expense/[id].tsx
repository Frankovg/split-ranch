import { useLocalSearchParams } from 'expo-router';
import { withGroupRoute } from '@/features/groups/GroupRoute';
import { NewExpenseScreen } from '@/features/groups/NewExpenseScreen';

function EditExpenseRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <NewExpenseScreen expenseId={id} />;
}

export default withGroupRoute(EditExpenseRoute);
