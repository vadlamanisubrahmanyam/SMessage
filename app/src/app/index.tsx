import { Redirect } from 'expo-router';
import { useSession } from '@/lib/session';

export default function Index() {
  const session = useSession((s) => s.session);
  return <Redirect href={session ? '/chats' : '/join'} />;
}
