import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Shell } from '@/components/shell';
import { COOKIE } from '@/lib/server';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (!(await cookies()).has(COOKIE)) redirect('/');
  return <Suspense><Shell>{children}</Shell></Suspense>;
}
