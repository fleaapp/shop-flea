import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { requestNativePushRegistration } from '@/hooks/useNativePushNotifications';
import { useAdminOverview } from '@/hooks/admin/useAdminOverview';
import { enableAdminChime } from '@/lib/adminNotifications';
import { onAppResume } from '@/lib/appResume';
import type { AdminBadges } from '@/hooks/admin/useAdminBadges';

export default function AdminOverview({ badges }: { badges: AdminBadges }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const openActivity = async (id: string, path: string) => {
    await supabase.from('notifications').update({ is_read: true }).eq('id',id);
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['nav-badges'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
    navigate(path);
  };
  const { data, isLoading, isError, refetch } = useAdminOverview();
  const { triggerSubscribe } = usePushNotifications();
  const [permission,setPermission] = useState(false);
  const [enabling,setEnabling] = useState(false);
  const [expanded,setExpanded] = useState(false);
  const [sound,setSound] = useState(() => { try { return sessionStorage.getItem('flea-admin-sound') === 'on'; } catch { return false; } });
  const native = Capacitor.isNativePlatform();
  const platform = native ? Capacitor.getPlatform() : 'web';
  const enabled = permission && Boolean(data?.pushPlatforms.includes(platform));
  useEffect(() => {
    const check = async () => {
      if (native) setPermission((await PushNotifications.checkPermissions()).receive === 'granted');
      else setPermission('Notification' in window && Notification.permission === 'granted');
    };
    void check().catch(() => undefined);
    return onAppResume(() => { void check().catch(() => undefined); });
  },[native]);
  const enable = async () => {
    setEnabling(true);
    try {
      if (native) {
        const p = await PushNotifications.requestPermissions();
        setPermission(p.receive === 'granted');
        if (p.receive !== 'granted') { toast.info('Allow Flea notifications in your phone settings.'); return; }
        requestNativePushRegistration('admin-enable');
      } else {
        const standalone = matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
        if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone) { toast.info('Add Flea to your Home Screen, then enable alerts there.'); return; }
        if (!('Notification' in window)) { toast.info('Phone alerts are available in the Flea app or a supported browser.'); return; }
        await triggerSubscribe();
        setPermission(Notification.permission === 'granted');
        if (Notification.permission === 'denied') toast.info('Allow Flea notifications in your browser settings.');
      }
      await refetch();
    } catch { toast.error('Could not enable phone alerts. Please try again.'); }
    finally { setEnabling(false); }
  };
  const toggleSound = () => {
    const next = !sound; setSound(next);
    try { sessionStorage.setItem('flea-admin-sound', next ? 'on' : 'off'); } catch { /* optional */ }
    if (next) enableAdminChime();
  };
  const metrics = [
    { label: 'New accounts · 24h', value: data?.signups24h, icon: '👋', path: '/admin/users' },
    { label: 'Unread inquiries', value: badges.support + badges.contact, icon: '💬', path: '/admin?section=support' },
    { label: 'Pending approvals', value: badges.approvals, icon: '⚠️', path: '/admin/approvals' },
    { label: 'Active orders', value: data?.activeOrders, icon: '📦', path: '/admin/transactions' },
  ];
  return <>
    <section className="space-y-3" aria-label="Admin overview">
      <div className="flex items-center justify-between"><h2 className="text-lg font-bold">At a glance</h2><Button variant="ghost" size="icon" aria-label="Refresh dashboard" disabled={isLoading} onClick={() => void refetch()}><RefreshCw className="h-4 w-4" /></Button></div>
      {isError && <div role="alert" className="flex items-center justify-between text-sm text-destructive">Could not load activity.<Button variant="ghost" onClick={() => void refetch()}>Retry</Button></div>}
      <div className="grid grid-cols-2 gap-3">{metrics.map(m => <Button key={m.label} variant="outline" onClick={() => navigate(m.path)} className="h-auto min-h-24 items-start justify-start rounded-lg p-3 text-left whitespace-normal"><span className="flex w-full flex-col gap-1"><span className="flex justify-between"><span className="text-2xl font-bold">{m.value === undefined ? '–' : m.value}</span><span aria-hidden="true">{m.icon}</span></span><span className="text-xs text-muted-foreground">{m.label}</span></span></Button>)}</div>
      <div className="flex items-center gap-2 border-b border-border pb-4"><Button className="flex-1" variant={enabled ? 'outline' : 'default'} disabled={enabling} onClick={() => void enable()}>{enabled ? <Check className="mr-2 h-4 w-4" /> : <Bell className="mr-2 h-4 w-4" />}{enabled ? 'Phone alerts on' : enabling ? 'Enabling…' : 'Enable phone alerts'}</Button><Button variant="outline" size="icon" aria-label={sound ? 'Mute admin chime' : 'Enable admin chime'} title={sound ? 'Mute admin chime' : 'Enable admin chime'} aria-pressed={sound} onClick={toggleSound}>{sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</Button></div>
    </section>
    <section aria-label="Recent activity"><div className="mb-2 flex justify-between items-center"><h2 className="text-lg font-bold">Latest activity</h2><span className="text-xs text-muted-foreground">{data?.activeListings ?? '–'} active listings</span></div>
      {isLoading ? <p role="status" className="py-4 text-sm text-muted-foreground">Loading activity…</p> : !isError && !data?.activity.length ? <p className="py-4 text-sm text-muted-foreground">No new activity yet.</p> : null}
      {(expanded ? data?.activity : data?.activity.slice(0,5))?.map(a => <Button key={a.id} variant="ghost" className="h-auto w-full justify-start rounded-none border-b border-border px-0 py-3 text-left whitespace-normal" onClick={() => void openActivity(a.id,a.path)}><span className="mr-3 text-xl" aria-hidden="true">{({ signup:'👋',contact:'📥',support:'💬',dispute:'⚠️' } as Record<string,string>)[a.kind]}</span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{a.title}</span><span className="block break-words text-xs text-muted-foreground">{a.message}</span></span><time className="ml-2 shrink-0 text-[10px] text-muted-foreground" dateTime={a.created_at}>{new Date(a.created_at).toLocaleDateString('en-AU',{day:'numeric',month:'short'})}</time></Button>)}
      {data && data.activity.length > 5 && <Button variant="ghost" className="w-full" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'View more activity'}</Button>}
    </section>
  </>;
}
