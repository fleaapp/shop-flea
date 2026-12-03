import { useEffect, useState } from 'react';
import { markAdminTabSeen } from '@/lib/adminLastSeen';

import { useNavigate, useSearchParams } from 'react-router-dom';
import { ShoppingBag, Settings, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

import { useAdminChatThreads } from '@/hooks/admin/useAdminChatThreads';
import { useAdminChatMessages } from '@/hooks/admin/useAdminChatMessages';
import { useAdminReports } from '@/hooks/admin/useAdminReports';
import { useAdminBannedUsers } from '@/hooks/admin/useAdminBannedUsers';
import { useAdminSuggestions } from '@/hooks/admin/useAdminSuggestions';
import { useAdminWaitlist } from '@/hooks/admin/useAdminWaitlist';
import { useAdminContactSubmissions } from '@/hooks/admin/useAdminContactSubmissions';
import { useAdminBadges } from '@/hooks/admin/useAdminBadges';
import type { ChatThread } from '@/types/admin/chat';
import type { Report } from '@/types/admin/reports';
import { ThreadList } from '@/components/admin/dashboard/ThreadList';
import { ConversationView } from '@/components/admin/dashboard/ConversationView';
import { ReportList } from '@/components/admin/dashboard/ReportList';
import { ReportDetail } from '@/components/admin/dashboard/ReportDetail';
import { BannedUsersList } from '@/components/admin/dashboard/BannedUsersList';
import { SuggestionsList } from '@/components/admin/dashboard/SuggestionsList';
import { WaitlistList } from '@/components/admin/dashboard/WaitlistList';
import { ContactSubmissionsList } from '@/components/admin/dashboard/ContactSubmissionsList';
import { useAuth } from '@/context/AuthContext';
import AdminOverview from '@/components/admin/dashboard/AdminOverview';
import { useIsMobile } from '@/hooks/use-mobile';

type Section =
  | 'support' | 'reports' | 'bans' | 'suggestions' | 'waitlist' | 'contact';

type MenuItem = {
  key: string;
  icon: string;
  label: string;
  route?: string;
  section?: Section;
  badge?: number;
};

export default function AdminDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const section = params.get('section') as Section | null;
  const { badges } = useAdminBadges();

  const groups: { title: string; items: MenuItem[] }[] = [
    {
      title: 'Inbox & review',
      items: [
        { key: 'contact', icon: '📥', label: 'Contacts', section: 'contact', badge: badges.contact },
        { key: 'support', icon: '💬', label: 'Support chats', section: 'support', badge: badges.support },
        { key: 'reports', icon: '🚩', label: 'Reports', section: 'reports', badge: badges.reports },
        { key: 'bans', icon: '⛔️', label: 'Banned users', section: 'bans', badge: badges.bans },
        { key: 'approvals', icon: '✅', label: 'Approvals', route: '/admin/approvals', badge: badges.approvals },
        { key: 'refunds', icon: '↩️', label: 'Refunds & disputes', route: '/admin/refunds', badge: badges.refunds },
      ],
    },
    {
      title: 'Marketplace',
      items: [
        { key: 'users', icon: '👥', label: 'Users', route: '/admin/users', badge: badges.users },
        { key: 'suggestions', icon: '📮', label: 'User suggestions', section: 'suggestions', badge: badges.suggestions },
        { key: 'waitlist', icon: '📬', label: 'Waitlist', section: 'waitlist', badge: badges.waitlist },
        { key: 'listings', icon: '✈️', label: 'Listings', route: '/admin/listings', badge: badges.listings },
        { key: 'brands', icon: '🏷️', label: 'Brands', route: '/admin/brands', badge: badges.brands },
        { key: 'transactions', icon: '💳', label: 'Transactions', route: '/admin/transactions', badge: badges.transactions },
        { key: 'payout-reviews', icon: '🔎', label: 'Payout review', route: '/admin/payout-reviews' },
      ],
    },
    {
      title: 'System',
      items: [
        { key: 'error_logs', icon: '🪵', label: 'Runtime error logs', route: '/admin/error-logs', badge: badges.errorLogs },
        { key: 'errors', icon: '🛡️', label: 'System diagnostics', route: '/admin/errors' },
      ],
    },
  ];

  if (section) return <SectionView section={section} onBack={() => setParams({})} />;

  return (
    <div className="admin-scope admin-dashboard native-safe-top fixed inset-0 flex flex-col bg-background overflow-hidden">
      <header className="shrink-0 flex items-center justify-between border-b border-border bg-background px-4 py-3">
        <h1 className="text-xl font-bold">Flea <span className="text-muted-foreground font-medium">admin</span></h1>
        <div className="flex items-center gap-1"><Button variant="ghost" size="icon" aria-label="Settings" onClick={() => navigate('/settings')}><Settings className="h-4 w-4" /></Button><Button variant="outline" size="sm" onClick={() => { try { sessionStorage.setItem(`flea-admin-mode-${user?.id}`, 'shop'); } catch {} navigate('/'); }}><ShoppingBag className="mr-2 h-4 w-4" />Shop Flea</Button></div>
      </header>
      <main className="flex-1 overflow-y-auto"><div className="mx-auto max-w-3xl px-4 pt-3 pb-12 space-y-6">
        <AdminOverview badges={badges} />
        {groups.map((group) => <section key={group.title}>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{group.title}</h2>
          <div className="grid grid-cols-2 gap-x-4">{group.items.map(item => <Button key={item.key} variant="ghost" onClick={() => { if (item.route) navigate(item.route); else if (item.section) setParams({ section: item.section }); }} className="h-auto min-h-12 justify-start rounded-none border-b border-border px-0 py-3 whitespace-normal text-left">
            <span aria-hidden="true" className="mr-2 shrink-0">{item.icon}</span><span className="flex-1 text-xs font-medium">{item.label}</span>
            {!!item.badge && <span className="ml-1 rounded-full bg-destructive text-destructive-foreground px-1.5 text-[10px] font-bold">{item.badge > 99 ? '99+' : item.badge}</span>}<ChevronRight className="ml-1 h-3 w-3 shrink-0 text-muted-foreground" />
          </Button>)}</div>
        </section>)}
      </div></main>
    </div>
  );
}

function SectionView({ section, onBack }: { section: Section; onBack: () => void }) {
  const isMobile = useIsMobile();
  const [selectedThread, setSelectedThread] = useState<ChatThread | null>(null);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);

  const { threads, loading: tLoading, filter: tFilter, setFilter: setTFilter, updateThreadStatus } = useAdminChatThreads();
  const { messages, loading: mLoading, sending, sendMessage } = useAdminChatMessages(selectedThread?.id || null);
  const { reports, loading: rLoading, filter: rFilter, setFilter: setRFilter, updateReportStatus, pendingCount, reportTallyByUser } = useAdminReports();
  const { bannedUsers, loading: bLoading, filter: bFilter, setFilter: setBFilter, banUser, updateBanStatus, activeCount, liftedCount } = useAdminBannedUsers();
  const { suggestions, loading: sLoading, markAsRead } = useAdminSuggestions();
  const { entries: waitlistEntries, loading: wLoading, error: wError, refresh: refreshWaitlist } = useAdminWaitlist();
  const { submissions: contactSubs, loading: cLoading, error: cError, refresh: refreshContact } = useAdminContactSubmissions();

  useEffect(() => {
    if (section === 'support') markAdminTabSeen('support');
    if (section === 'reports') markAdminTabSeen('reports');
    if (section === 'bans') markAdminTabSeen('bans');
    if (section === 'suggestions') markAdminTabSeen('suggestions');
    if (section === 'waitlist') markAdminTabSeen('waitlist');
    if (section === 'contact') markAdminTabSeen('contact');
  }, [section]);


  const handleStatus = async (threadId: string, status: 'active' | 'resolved') => {
    await updateThreadStatus(threadId, status);
    if (selectedThread?.id === threadId) setSelectedThread((p) => (p ? { ...p, status } : null));
  };

  const titles: Record<Section, string> = {
    support: '💬 Support chats',
    reports: '🚩 Reports',
    bans: '⛔️ Banned users',
    suggestions: '📮 Suggestions',
    waitlist: '📬 Waitlist',
    contact: '📥 Contact submissions',
  };

  const showThreadList = !isMobile || !selectedThread;
  const showConversation = !isMobile || !!selectedThread;
  const showReportList = !isMobile || !selectedReport;
  const showReportDetail = !isMobile || !!selectedReport;

  return (
    <div className="admin-scope native-safe-top fixed inset-0 flex flex-col bg-background overflow-hidden">
      <header className="sticky top-0 z-40 flex items-center gap-2 border-b border-border bg-background px-4 py-3">
        <Button variant="ghost" size="icon" aria-label="Back" onClick={() => { setSelectedThread(null); setSelectedReport(null); onBack(); }}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <h1 className="flex-1 text-center text-lg font-bold">{titles[section]}</h1>
        <div className="w-8" />
      </header>

      <div className="flex flex-1 overflow-hidden">
        {section === 'support' && (
          <>
            {showThreadList && (
              <div className={isMobile ? 'w-full' : 'w-96 shrink-0'}>
                <ThreadList threads={threads} loading={tLoading} selectedThreadId={selectedThread?.id || null} onSelectThread={setSelectedThread} filter={tFilter} onFilterChange={setTFilter} />
              </div>
            )}
            {showConversation && (
              <div className="flex-1">
                <ConversationView thread={selectedThread} messages={messages} loading={mLoading} sending={sending} onSendMessage={sendMessage} onUpdateStatus={handleStatus} onBack={isMobile ? () => setSelectedThread(null) : undefined} />
              </div>
            )}
          </>
        )}
        {section === 'reports' && (
          <>
            {showReportList && (
              <div className={isMobile ? 'w-full' : 'w-96 shrink-0'}>
                <ReportList reports={reports} loading={rLoading} filter={rFilter} onFilterChange={setRFilter} selectedReportId={selectedReport?.id || null} onSelectReport={setSelectedReport} pendingCount={pendingCount} reportTallyByUser={reportTallyByUser} />
              </div>
            )}
            {showReportDetail && (
              <div className="flex-1">
                <ReportDetail report={selectedReport} onUpdateStatus={updateReportStatus} onBanUser={banUser} onBack={isMobile ? () => setSelectedReport(null) : undefined} reportTallyByUser={reportTallyByUser} />
              </div>
            )}
          </>
        )}
        {section === 'bans' && (
          <div className="flex-1">
            <BannedUsersList bannedUsers={bannedUsers} loading={bLoading} filter={bFilter} onFilterChange={setBFilter} onUpdateBanStatus={updateBanStatus} activeCount={activeCount} liftedCount={liftedCount} />
          </div>
        )}
        {section === 'suggestions' && (
          <div className="flex-1">
            <SuggestionsList suggestions={suggestions} loading={sLoading} onMarkAsRead={markAsRead} />
          </div>
        )}
        {section === 'waitlist' && (
          <div className="flex-1">
            <WaitlistList entries={waitlistEntries} loading={wLoading} error={wError} onRefresh={refreshWaitlist} />
          </div>
        )}
        {section === 'contact' && (
          <div className="flex-1">
            <ContactSubmissionsList submissions={contactSubs} loading={cLoading} error={cError} onRefresh={refreshContact} />
          </div>
        )}
      </div>
    </div>
  );
}
