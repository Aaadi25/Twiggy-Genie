import type { Metadata } from 'next';
import { Explore } from '@/components/explore';

export const metadata: Metadata = { title: 'Explore' };
export default function Page() {
  return <Explore />;
}
