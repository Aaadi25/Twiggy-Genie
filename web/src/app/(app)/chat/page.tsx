import type { Metadata } from 'next';
import { Chat } from '@/components/chat';

export const metadata: Metadata = { title: 'Chat' };
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  return <Chat initialId={(await searchParams).c} />;
}
