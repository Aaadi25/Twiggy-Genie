'use client';
import { Copy, KeyRound, Save } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, useLoad } from '@/lib/api';
import type { Meta, User } from '@/lib/types';
import { ProfileFields, profileBody, type ProfileForm } from './profile-fields';
import { Button, ErrorNote, Loading, PageTitle, Panel } from './ui';

export function Profile() {
  const { data, error: loadError } = useLoad<{ user: User }>('/api/profile');
  const { data: meta } = useLoad<Meta>('/api/meta');
  const [form, setForm] = useState<ProfileForm>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (data) {
      const { name, diet, allergens, default_budget, city, address } = data.user;
      setForm({ name, diet, allergens, city, address, default_budget: default_budget ? String(default_budget) : '' });
    }
  }, [data]);

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what);
    setNote(undefined);
    try {
      await job();
    } catch (err) {
      setNote({ ok: false, text: (err as Error).message });
    }
    setBusy('');
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run('save', async () => {
      await api('/api/profile', { method: 'PATCH', body: profileBody(form!) });
      setNote({ ok: true, text: 'Saved. Genie uses this from your next message.' });
    });
  };
  if (loadError) return <div className="p-6"><ErrorNote>{loadError}</ErrorNote></div>;
  if (!form) return <Loading />;
  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <PageTitle title="Profile">Genie never adds a dish that breaks your diet or contains one of your allergens.</PageTitle>
      <Panel className="p-5">
        <form onSubmit={save} className="space-y-4">
          <ProfileFields form={form} meta={meta} set={(patch) => setForm({ ...form, ...patch })} />
          <Button type="submit" icon={Save} busy={busy === 'save'}>Save</Button>
        </form>
      </Panel>
      {note && <div className="mt-4" role="status">{note.ok ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">{note.text}</p> : <ErrorNote>{note.text}</ErrorNote>}</div>}
      <Panel className="mt-6 p-5">
        <h2 className="flex items-center gap-2 font-semibold"><KeyRound className="size-4 text-brand-600" />Use Twiggy in another assistant</h2>
        <p className="mt-1 text-sm text-navy-800/75">Create a token for Claude Desktop, Cursor or MCP Inspector. It lets that app order for you, so treat it like a password. It is valid for 60 days and shown once.</p>
        {token ? (
          <div className="mt-3 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-navy-900 px-3 py-2 text-xs text-white">{token}</code>
            <Button kind="soft" icon={Copy} onClick={() => void navigator.clipboard.writeText(token)}>Copy</Button>
          </div>
        ) : (
          <Button kind="soft" className="mt-3" busy={busy === 'token'}
            onClick={() => void run('token', async () => setToken((await api<{ token: string }>('/api/mcp-token', { method: 'POST', body: {} })).token))}>Create token</Button>
        )}
      </Panel>
    </div>
  );
}
