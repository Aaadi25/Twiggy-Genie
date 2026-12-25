import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Landing } from '@/components/landing';
import { COOKIE } from '@/lib/server';

export default async function Home() {
  if ((await cookies()).has(COOKIE)) redirect('/chat');
  return <Landing />;
}
