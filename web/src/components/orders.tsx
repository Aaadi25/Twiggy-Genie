'use client';
import Link from 'next/link';
import { useLoad } from '@/lib/api';
import type { Order } from '@/lib/types';
import { OrderCard } from './order';
import { ErrorNote, Loading, PageTitle, Panel } from './ui';

export function Orders() {
  const { data, error, loading } = useLoad<{ orders: Order[] }>('/api/orders');
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <PageTitle title="Orders">Your last 10 orders. Active ones update live.</PageTitle>
      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && <Loading />}
      {data && !data.orders.length && <Panel className="max-w-md text-sm">No orders yet. <Link href="/chat" className="font-semibold text-brand-700 underline underline-offset-4">Ask Genie for something</Link></Panel>}
      <div className="grid items-start gap-4 md:grid-cols-2">{data?.orders.map((o) => <OrderCard key={o.order_id} order={o} />)}</div>
    </div>
  );
}
