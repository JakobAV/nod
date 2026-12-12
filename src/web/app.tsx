import { plainText } from './lib/markdown';
import {
  lazy,
  Suspense,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowLeft } from './components/icons';
import { Chat } from './pages/chat';
import { BotChat } from './pages/bot-chat';
import { ChatTop, BotNav, PanelProvider, NewBotDialog, Toasts, newBot } from './components/bots';
import { SettingsNav } from './components/settings-nav';
import {
  ChatBots,
  chatUnread,
  readChatCursors,
  botIdOf,
  botPath,
  writeChatCursor,
} from './lib/bots';
import { streamsForChat } from './lib/streams';
import { useAppState } from './hooks/use-app-state';
import type { Artifact } from '../shared/contracts';
import { useChatUnread } from './hooks/use-chat-unread';
import { useBrowserNotifications } from './hooks/use-browser-notifications';
import { prefetchPageData } from './hooks/use-page-data';
import { Button, Notice } from './components/ui';
import { ChatSkeleton } from './components/startup';
import { SetupProgress } from './components/setup-progress';
import { ServerAccess } from './components/server-access';
import { Sidebar } from './components/sidebar';
import { PageHeader } from './components/page-title';
import { ComputerNotice } from './components/computer-notice';
import { DesktopUpdateToast } from './components/desktop-update-toast';
import { SleepNotice, useSleepNotice } from './components/sleep-notice';
import { FeedbackDialog } from './components/feedback';
import { createFeedbackCapture } from './lib/feedback-capture';
import { navigate, replaceNavigation, sidebarItems, subscribeNavigation } from './lib/navigation';
import { appPagePath, preparedWorkId } from '../shared/app-links';
import { parseClayAvatar } from '../shared/clay-avatar';
import { readUiPreference, writeUiPreference } from './lib/ui-preferences';
import type { AccountPreferences, AccountUpdate, SessionResponse } from '../shared/account';
import type { useSession } from './hooks/use-session';
import { isSettingsPage, settingsSections } from './lib/settings-sections';
import { capturePageview } from './lib/analytics';

const Usage = lazy(() => import('./pages/usage').then((m) => ({ default: m.Usage })));
const Vault = lazy(() => import('./pages/vault').then((m) => ({ default: m.Vault })));
const Apps = lazy(() => import('./pages/apps').then((m) => ({ default: m.Apps })));
const Channels = lazy(() => import('./pages/channels').then((m) => ({ default: m.Channels })));
const Artifacts = lazy(() => import('./pages/artifacts').then((m) => ({ default: m.Artifacts })));
const Payment = lazy(() => import('./pages/payment').then((m) => ({ default: m.Payment })));
const Scheduled = lazy(() => import('./pages/tasks').then((m) => ({ default: m.Scheduled })));
const PreparedWork = lazy(() =>
  import('./pages/prepared').then((m) => ({ default: m.PreparedWork })),
);
const BrowserWindow = lazy(() =>
  import('./pages/browser').then((m) => ({ default: m.BrowserWindow })),
);
const Privacy = lazy(() => import('./pages/privacy').then((m) => ({ default: m.Privacy })));
const Onboarding = lazy(() =>
  import('./pages/onboarding').then((m) => ({ default: m.Onboarding })),
);
const AccountSettings = lazy(() =>
  import('./components/account-settings').then((m) => ({ default: m.AccountSettings })),
);
const MeetNods = lazy(() => import('./components/meet-nods'));
const SurveyCard = lazy(() =>
  import('./components/survey-card').then((m) => ({ default: m.SurveyCard })),
);
import type { AccountControls, AccountTab } from './components/account-menu';
import { usePageData } from './hooks/use-page-data';
import { resolveBrowserRegion, setDateFormat } from './lib/date-format';
import { useBrowserTimeZone } from './hooks/use-browser-time-zone';
import { finishOnboarding } from './lib/onboarding';
import {
  desktopRuntimeAvailable,
  desktopSettingsAvailable,
  desktopRendererReady,
  onFeedbackRequested,
  subscribeDesktopFocusMessage,
  subscribeDesktopSettings,
  subscribeDesktopNavigation,
  subscribeDesktopStatus,
  desktopStatus,
} from './lib/desktop';

function replayingOnboarding(path: string) {
  return (import.meta.env?.DEV === true || desktopSettingsAvailable()) && path === '/onboarding';
}
function useSavedDateFormat() {
  const { data } = usePageData<AccountPreferences>('/api/preferences');
  useEffect(() => {
    if (!data) return;
    let cancel = () => {};
    const update = () => {
      cancel();
      setDateFormat(data);
      const resolve = () => {
        resolveBrowserRegion();
        setDateFormat(data);
      };
      if (typeof window.requestIdleCallback === 'function') {
        const handle = window.requestIdleCallback(resolve, { timeout: 1000 });
        cancel = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(resolve, 0);
        cancel = () => window.clearTimeout(handle);
      }
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('languagechange', update);
    return () => {
      cancel();
      window.removeEventListener('focus', update);
      window.removeEventListener('languagechange', update);
    };
  }, [data]);
}

function settingsPage(path: string) {
  return isSettingsPage(path);
}

function Workspace({
  path,
  session,
  account,
  onFeedback,
  onDismissFeedbackDiscovery,
  initialFocusMessageId,
  onFocusMessageHandled,
  settings,
  onReturnToMemory,
}: {
  path: string;
  session: SessionResponse;
  account: AccountControls;
  onFeedback(): void;
  onDismissFeedbackDiscovery?(): void;
  initialFocusMessageId?: string;
  onFocusMessageHandled(): void;
  settings: ReactNode;
  onReturnToMemory?(): void;
}) {
  const { state, streams, error, connected, refresh, resetConversation, persistBotStreams } =
    useAppState(session.user!.id);
  const unread = useChatUnread(session.user!.id, state);
  useBrowserNotifications(session.user!.id, state);
  useSleepNotice(Boolean(state?.sleepNotice));
  useSavedDateFormat();
  useBrowserTimeZone();
  const [panelHidden, setPanelHidden] = useState(
    () => readUiPreference('nod.side-panel') === 'hidden',
  );
  const [mainTools, setMainTools] = useState<HTMLDivElement | null>(null);
  const [pendingMessageFocus, setPendingMessageFocus] = useState(initialFocusMessageId);
  const [botFocus, setBotFocus] = useState<{ botId: string; messageId: string }>();
  useEffect(() => {
    if (botFocus && path !== botPath(botFocus.botId)) setBotFocus(undefined);
  }, [path]);
  useEffect(() => {
    if (initialFocusMessageId) onFocusMessageHandled();
  }, [initialFocusMessageId]);
  const [notificationTarget, setNotificationTarget] = useState<{
    threadId: string;
    messageId: string;
    botId?: string;
  } | null>();
  const [chatRequests, setChatRequests] = useState<
    Array<{ id: string; text: string; botId?: string }>
  >([]);
  const ownerId = session.user!.id;
  const openBotId = botIdOf(path);
  const [chatCursors, setChatCursors] = useState<Record<string, string>>(() =>
    readChatCursors(ownerId),
  );
  const bots = state?.bots ?? [];
  const openBot = bots.find((bot) => bot.id === openBotId);
  const inSettings = path.startsWith('/settings') || path === '/usage' || path === '/vault';
  const chatTone = openBot ? parseClayAvatar(openBot.avatar)?.color : undefined;
  useEffect(() => {
    const changed = () => void refresh();
    window.addEventListener('nod:bots-changed', changed);
    return () => window.removeEventListener('nod:bots-changed', changed);
  }, [refresh]);
  const lastSettings = useRef('/settings');
  if (inSettings) lastSettings.current = path;
  const mainStreams = useMemo(() => streamsForChat(streams, null), [streams]);
  const mainState = useMemo(
    () =>
      state && {
        ...state,
        turns: state.turns.filter((turn) => !turn.botId),
        tasks: state.tasks?.filter((task) => !task.botId),
        verificationRequests: state.verificationRequests?.filter((request) => !request.botId),
        activity: state.activity?.filter((item) => !item.botId),
      },
    [state],
  );
  const lastMain = state?.messages.findLast((message) => message.text.trim());
  const nodLine = lastMain
    ? `${lastMain.role === 'user' ? 'You: ' : ''}${plainText(lastMain.text)}`
    : '';
  const nodWorking = Boolean(
    connected && state?.activity?.some((item) => !item.background && !item.botId),
  );
  const [introClosed, setIntroClosed] = useState(false);
  const [attachmentRequests, setAttachmentRequests] = useState<
    Array<{ id: string; artifact: Artifact; botId?: string }>
  >([]);
  const attachInChat = (artifact: Artifact, botId?: string) => {
    setAttachmentRequests((current) => [...current, { id: crypto.randomUUID(), artifact, botId }]);
    navigate(botId ? botPath(botId) : '/');
  };
  const handleAttachmentRequest = (id: string) =>
    setAttachmentRequests((current) => current.filter((request) => request.id !== id));
  const askInChat = (text: string, botId?: string) => {
    setChatRequests((current) => [...current, { id: crypto.randomUUID(), text, botId }]);
    navigate(botId ? botPath(botId) : '/');
  };
  const handleRequest = (id: string) =>
    setChatRequests((current) => current.filter((request) => request.id !== id));
  useEffect(() => subscribeDesktopFocusMessage(setNotificationTarget), []);
  useEffect(() => {
    if (notificationTarget === undefined || (notificationTarget && !state)) return;
    setNotificationTarget(undefined);
    if (notificationTarget && notificationTarget.threadId !== state?.threadId) return;
    const botId = notificationTarget?.botId;
    if (botId) {
      setBotFocus({ botId, messageId: notificationTarget.messageId });
      return navigate(botPath(botId));
    }
    navigate('/');
    if (notificationTarget)
      window.setTimeout(() =>
        window.dispatchEvent(
          new CustomEvent('nod:focus-message', {
            detail: { messageId: notificationTarget.messageId },
          }),
        ),
      );
  }, [notificationTarget, state]);
  useEffect(() => {
    const focusMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ messageId?: unknown; botId?: unknown }>).detail;
      if (typeof detail?.messageId !== 'string') return;
      if (typeof detail.botId === 'string') {
        setBotFocus({ botId: detail.botId, messageId: detail.messageId });
        return navigate(botPath(detail.botId));
      }
      if (!state) setPendingMessageFocus(detail.messageId);
      navigate('/');
    };
    window.addEventListener('nod:focus-message', focusMessage);
    return () => window.removeEventListener('nod:focus-message', focusMessage);
  }, [state]);
  const hasMessages = state ? state.messages.length > 0 : null;
  useEffect(() => {
    if (hasMessages !== null)
      writeUiPreference('nod.chat-layout', hasMessages ? 'conversation' : 'welcome');
  }, [hasMessages]);
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setEntering(false), 600);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    prefetchPageData([
      '/api/vault',
      '/api/vault/activity',
      '/api/trust',
      '/api/tasks',
      '/api/schedules',
      '/api/apps',
      '/api/apps/catalog',
      '/api/memory',
    ]);
  }, []);
  useEffect(() => {
    writeUiPreference('nod.side-panel', panelHidden ? 'hidden' : 'shown');
  }, [panelHidden]);
  const shell = useRef<HTMLDivElement>(null);
  function toggleSidebar() {
    setPanelHidden((value) => !value);
  }
  return (
    <div
      ref={shell}
      data-tone={chatTone}
      className={`app-shell${entering ? ' shell-entering' : ''}${inSettings ? ' settings-open' : ''}`}
    >
      <PanelProvider
        path={path}
        bot={path === '/' ? undefined : openBot}
        available={path === '/' || Boolean(openBot)}
        ready={Boolean(state)}
        threadId={state?.threadId}
        tasks={state?.tasks ?? []}
        activity={connected ? (state?.activity ?? []) : []}
        onAsk={(text) => askInChat(text, path === '/' ? undefined : openBot?.id)}
      >
        <a href="#workspace" className="skip-link">
          Skip to content
        </a>
        <Sidebar
          nav={
            <BotNav
              bots={bots}
              activity={state?.activity}
              activeId={openBotId}
              mainActive={path === '/'}
              nodLine={nodLine}
              nodWorking={nodWorking}
              nodUnread={path !== '/' && (unread.count > 0 || unread.pending)}
              path={path}
              settingsActive={inSettings}
              unread={(bot) => chatUnread(bot, chatCursors)}
              onNavigate={navigate}
              onSettings={() => navigate(lastSettings.current)}
              rail={panelHidden}
            />
          }
          panelHidden={panelHidden}
          onToggle={toggleSidebar}
          onNavigate={navigate}
        />
        <ChatBots.Provider value={bots}>
          <div className="workspace-frame">
            <div className="workspace-body">
              <main
                id="workspace"
                className={`main-workspace${inSettings ? ' main-settings' : ''}`}
                tabIndex={-1}
              >
                {inSettings && <SettingsNav path={path} account={account} onNavigate={navigate} />}
                {!inSettings && <PageHeader path={path} />}
                <div className="chat-route chat-surface" hidden={path !== '/'}>
                  {state && <ChatTop toolsRef={setMainTools} />}
                  {state ? (
                    <Chat
                      turnTraces={session.capabilities.turnTraces === true}
                      onReset={
                        session.capabilities.turnTraces === true
                          ? (threadId) => resetConversation(threadId, true)
                          : undefined
                      }
                      ownerId={ownerId}
                      state={mainState!}
                      streams={mainStreams}
                      connected={connected}
                      refresh={refresh}
                      initialFocusMessageId={pendingMessageFocus}
                      onReturnToMemory={onReturnToMemory}
                      toolbarActions={path === '/' ? mainTools : null}
                      visible={path === '/'}
                      readCursor={unread.cursor}
                      readUnavailable={unread.unavailable}
                      onReadLatest={unread.markRead}
                      onFeedback={onFeedback}
                      onDismissFeedbackDiscovery={onDismissFeedbackDiscovery}
                      requestedMessage={chatRequests.find((request) => !request.botId)}
                      onRequestHandled={handleRequest}
                      requestedAttachment={attachmentRequests.find((request) => !request.botId)}
                      onAttachmentHandled={handleAttachmentRequest}
                    />
                  ) : error ? (
                    <div className="initial-loading">
                      <Notice>{error}</Notice>
                      <Button variant="outline" onClick={() => void refresh()}>
                        Try again
                      </Button>
                    </div>
                  ) : (
                    <ChatSkeleton />
                  )}
                </div>
                {openBot && state && (
                  <BotChat
                    key={openBot.id}
                    bot={openBot}
                    focusMessageId={botFocus?.botId === openBot.id ? botFocus.messageId : undefined}
                    onReturnToMemory={onReturnToMemory}
                    ownerId={ownerId}
                    state={state}
                    streams={streams}
                    onMessagesLoaded={(messages, settledTurnIds) =>
                      persistBotStreams(openBot.id, messages, settledTurnIds)
                    }
                    connected={connected}
                    refresh={refresh}
                    visible
                    onNavigate={navigate}
                    onRead={(chatId, at) => setChatCursors(writeChatCursor(ownerId, chatId, at))}
                    onFeedback={onFeedback}
                    requestedMessage={chatRequests.find((request) => request.botId === openBot.id)}
                    onRequestHandled={handleRequest}
                    requestedAttachment={attachmentRequests.find(
                      (request) => request.botId === openBot.id,
                    )}
                    onAttachmentHandled={handleAttachmentRequest}
                  />
                )}
                <Suspense fallback={null}>
                  {(path === '/usage' || path === '/vault') && (
                    <>
                      <Usage hidden={path !== '/usage'} />
                      <Vault hidden={path !== '/vault'} />
                    </>
                  )}
                  {path === '/apps' && (
                    <Apps key={ownerId} configuration={state?.configuration} onAsk={askInChat} />
                  )}
                  {path === '/channels' && <Channels />}
                  {path === '/artifacts' && <Artifacts bots={bots} onAttach={attachInChat} />}
                  {path === '/tasks' && (
                    <Scheduled
                      onAsk={askInChat}
                      activity={connected ? state?.activity : undefined}
                    />
                  )}
                  {preparedWorkId(path) && <PreparedWork key={path} id={preparedWorkId(path)!} />}
                  {settings}
                </Suspense>
                {!settingsPage(path) &&
                  !preparedWorkId(path) &&
                  !(openBotId && (openBot || !state)) &&
                  !sidebarItems.some((item) => item.path === path) && (
                    <div className="empty-state">
                      <h1>This page isn’t here.</h1>
                      <Button variant="outline" onClick={() => navigate('/')}>
                        <ArrowLeft size={16} />
                        Back to chat
                      </Button>
                    </div>
                  )}
                {state && (error || !connected) && (
                  <div className="connection-notice">
                    <Notice kind={error ? 'error' : 'info'}>{error || 'Reconnecting…'}</Notice>
                  </div>
                )}
              </main>
            </div>
          </div>
        </ChatBots.Provider>
      </PanelProvider>
      <NewBotDialog bots={bots} onCreated={(bot) => navigate(botPath(bot.id))} />
      {state && !account.botsIntroSeen && !introClosed && (
        <Suspense fallback={null}>
          <MeetNods
            onDone={() => {
              setIntroClosed(true);
              void account.onBotsIntroSeen();
            }}
            onCreate={newBot}
          />
        </Suspense>
      )}
      <Toasts />
    </div>
  );
}
function BrowserNotificationWindow({
  ownerId,
  onFocusMessage,
}: {
  ownerId: string;
  onFocusMessage(messageId: string): void;
}) {
  const { state } = useAppState(ownerId);
  useBrowserNotifications(ownerId, state);
  useEffect(() => {
    const focusMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ messageId?: unknown }>).detail;
      if (typeof detail?.messageId === 'string') {
        onFocusMessage(detail.messageId);
        navigate('/');
      }
    };
    window.addEventListener('nod:focus-message', focusMessage);
    return () => window.removeEventListener('nod:focus-message', focusMessage);
  }, [onFocusMessage]);
  return <BrowserWindow />;
}

function AuthenticatedApp({
  path,
  session,
  saving,
  onAccountUpdate,
  feedbackRequest,
  onFeedbackHandled,
}: {
  path: string;
  session: SessionResponse;
  saving: boolean;
  onAccountUpdate(change: AccountUpdate): Promise<void>;
  feedbackRequest: number;
  onFeedbackHandled(): void;
}) {
  const feedbackDiscoveryKey = `nod.feedback.discovery.${session.user!.id}` as const;
  const [feedbackDiscovery, setFeedbackDiscovery] = useState(
    () => readUiPreference(feedbackDiscoveryKey) === 'pending',
  );
  const dismissFeedbackDiscovery = () => {
    writeUiPreference(feedbackDiscoveryKey, 'dismissed');
    setFeedbackDiscovery(false);
  };
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackMounted, setFeedbackMounted] = useState(false);
  useEffect(() => {
    if (feedbackOpen) setFeedbackMounted(true);
  }, [feedbackOpen]);
  const [feedbackScreenshot, setFeedbackScreenshot] = useState<File | null>(null);
  const draftCapture = useMemo(() => createFeedbackCapture(session.user!.id), [session.user!.id]);
  const feedbackCapture = useRef<Promise<File | null> | null>(null);
  const feedbackTrigger = useRef<HTMLElement | null>(null);
  const openFeedback = async () => {
    if (feedbackOpen || feedbackCapture.current) return;
    dismissFeedbackDiscovery();
    feedbackTrigger.current =
      document.activeElement !== document.body ? (document.activeElement as HTMLElement) : null;
    const capture = draftCapture.capture();
    feedbackCapture.current = capture;
    const screenshot = await capture;
    if (feedbackCapture.current !== capture) return;
    feedbackCapture.current = null;
    setFeedbackScreenshot(screenshot);
    setFeedbackOpen(true);
  };
  useLayoutEffect(() => {
    setFeedbackOpen(false);
    setFeedbackScreenshot(null);
    return () => {
      feedbackCapture.current = null;
    };
  }, [session.user!.id]);
  useEffect(() => {
    if (!feedbackRequest) return;
    openFeedback();
    onFeedbackHandled();
  }, [feedbackRequest, onFeedbackHandled]);
  const settingsOpen = settingsPage(path);
  const [settingsMounted, setSettingsMounted] = useState(settingsOpen);
  useEffect(() => {
    if (settingsOpen) setSettingsMounted(true);
  }, [settingsOpen]);
  const inSettingsArea = settingsOpen || path === '/usage' || path === '/vault';
  const settingsReturn = useRef<{ path: string; trigger: HTMLElement | null }>({
    path: inSettingsArea || path === '/memory' ? '/' : path,
    trigger: null,
  });
  useEffect(() => {
    if (!inSettingsArea && path !== '/memory') settingsReturn.current = { path, trigger: null };
  }, [path, inSettingsArea]);
  const [browserNotificationTarget, setBrowserNotificationTarget] = useState<string>();
  const [memorySource, setMemorySource] = useState(false);
  useEffect(() => {
    if (path !== '/' && !botIdOf(path)) setMemorySource(false);
  }, [path]);
  useEffect(() => {
    const focus = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: unknown }>).detail;
      if (detail?.source !== 'memory') setMemorySource(false);
    };
    window.addEventListener('nod:focus-message', focus);
    return () => window.removeEventListener('nod:focus-message', focus);
  }, []);
  const [finishingOnboarding, setFinishingOnboarding] = useState(false);
  const onboarding =
    finishingOnboarding || !session.settings!.onboardingCompleted || replayingOnboarding(path);
  useEffect(() => {
    if (!onboarding || path === '/browser' || /^\/payments\/[^/]+\/?$/.test(path))
      desktopRendererReady();
  }, [onboarding, path]);
  const [settingsRequest, setSettingsRequest] = useState(0);
  const settingsTab: AccountTab =
    settingsSections.find((section) => section.path === path)?.label ?? 'General';
  const settingsPath = (tab: AccountTab) =>
    settingsSections.find((section) => section.label === tab)?.path ?? '/settings';
  const openSettings = (tab: AccountTab, trigger?: HTMLElement) => {
    const current = window.location.pathname;
    if (
      !settingsPage(current) &&
      current !== '/usage' &&
      current !== '/vault' &&
      current !== '/memory'
    )
      settingsReturn.current = {
        path: current,
        trigger:
          trigger ??
          (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
            ? document.activeElement
            : null),
      };
    setSettingsRequest((current) => current + 1);
    navigate(settingsPath(tab));
  };
  const openPage = (value: string, trigger?: HTMLElement) => {
    const destination = appPagePath(value);
    if (!destination) return;
    if (settingsPage(destination))
      openSettings(
        settingsSections.find((section) => section.path === destination)?.label ?? 'General',
        trigger,
      );
    else {
      navigate(destination);
      window.requestAnimationFrame(() => document.getElementById('workspace')?.focus());
    }
  };
  useEffect(
    () =>
      subscribeDesktopSettings((section) =>
        openSettings(section === 'models' ? 'Models' : 'General'),
      ),
    [],
  );
  const pendingDesktopPage = useRef<string | null>(null);
  useEffect(() => {
    if (!onboarding && pendingDesktopPage.current) {
      const destination = pendingDesktopPage.current;
      pendingDesktopPage.current = null;
      openPage(destination);
    }
    return subscribeDesktopNavigation((path) => {
      const destination = appPagePath(path);
      if (!destination) return;
      if (onboarding) {
        if (destination !== '/apps') pendingDesktopPage.current = destination;
      } else openPage(destination);
    });
  }, [onboarding]);
  useEffect(() => {
    if (path !== '/memory' || !session.settings!.onboardingCompleted) return;
    replaceNavigation('/settings/memory');
  }, [path, session.settings!.onboardingCompleted]);
  useEffect(() => {
    const openAppLink = (event: MouseEvent) => {
      const link =
        event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
      if (
        !link ||
        event.defaultPrevented ||
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        link.hasAttribute('download') ||
        (link.target && link.target !== '_self')
      )
        return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin || url.search || url.hash) return;
      const destination = appPagePath(url.pathname);
      if (!destination) return;
      event.preventDefault();
      openPage(destination, link);
    };
    document.addEventListener('click', openAppLink);
    return () => document.removeEventListener('click', openAppLink);
  }, []);
  useEffect(() => {
    if (!desktopSettingsAvailable()) return;
    const shortcut = (event: KeyboardEvent) => {
      const modifier = /Mac|iPhone|iPad/.test(navigator.platform)
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (
        !modifier ||
        event.key !== ',' ||
        event.altKey ||
        event.shiftKey ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      if (
        document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') &&
        !settingsOpen
      )
        return;
      event.preventDefault();
      if (!settingsOpen) openSettings('General');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [settingsOpen]);
  const account: AccountControls = {
    user: session.user!,
    theme: session.settings!.theme,
    usageData: session.settings!.usageData,
    traces: session.capabilities.traces ? session.settings!.traces : undefined,
    teamBotsNotified: session.settings!.teamBotsNotified,
    teamBotsDismissed: session.settings!.teamBotsDismissed,
    botsIntroSeen: session.settings!.botsIntroSeen,
    saving,
    onSettings: openSettings,
    onTheme: (theme) => onAccountUpdate({ theme }),
    onUsageData: (usageData) => onAccountUpdate({ usageData }),
    onTraces: (traces) => onAccountUpdate({ traces }),
    onTeamBotsNotify: () => onAccountUpdate({ teamBotsNotified: true }),
    onTeamBotsDismiss: () => onAccountUpdate({ teamBotsDismissed: true }),
    onBotsIntroSeen: () => onAccountUpdate({ botsIntroSeen: true }),
  };
  const allowed = path !== '/browser' || session.capabilities.developer;
  const payment = /^\/payments\/([^/]+)\/?$/.exec(path);
  return (
    <>
      {!allowed ? (
        <main className="empty-state">
          <h1>This page isn’t here.</h1>
          <Button variant="outline" onClick={() => navigate('/')}>
            Back to chat
          </Button>
        </main>
      ) : path === '/browser' ? (
        <Suspense fallback={null}>
          {desktopSettingsAvailable() ? (
            <BrowserWindow />
          ) : (
            <BrowserNotificationWindow
              key={session.user!.id}
              ownerId={session.user!.id}
              onFocusMessage={setBrowserNotificationTarget}
            />
          )}
        </Suspense>
      ) : payment ? (
        <Suspense fallback={null}>
          <Payment key={payment[1]} id={payment[1]} />
        </Suspense>
      ) : onboarding ? (
        <Suspense fallback={<SetupProgress title="Opening Nod…" />}>
          <Onboarding
            user={session.user!}
            onFeedback={openFeedback}
            usageShared={Boolean(session.analytics?.enabled)}
            updatesEmail={session.capabilities.updatesEmail}
            traces={account.traces}
            onTraces={account.onTraces}
            onComplete={async () => {
              setFinishingOnboarding(true);
              await finishOnboarding(session.settings!.onboardingCompleted, () =>
                onAccountUpdate({ onboardingCompleted: true }),
              );
              pendingDesktopPage.current = null;
              replaceNavigation('/');
              setFinishingOnboarding(false);
            }}
          />
        </Suspense>
      ) : (
        <>
          {Boolean(session.analytics?.enabled && session.analytics?.surveys) && (
            <Suspense fallback={null}>
              <SurveyCard />
            </Suspense>
          )}
          <Workspace
            path={path}
            session={session}
            account={account}
            initialFocusMessageId={browserNotificationTarget}
            onFocusMessageHandled={() => setBrowserNotificationTarget(undefined)}
            onReturnToMemory={memorySource ? () => openSettings('Memory') : undefined}
            settings={
              (settingsMounted || settingsOpen) && (
                <AccountSettings
                  account={account}
                  open={settingsOpen}
                  initialTab={settingsTab}
                  openRequest={settingsRequest}
                  onOpenSource={(messageId, botId) => {
                    setMemorySource(true);
                    window.dispatchEvent(
                      new CustomEvent('nod:focus-message', {
                        detail: { messageId, source: 'memory', ...(botId ? { botId } : {}) },
                      }),
                    );
                  }}
                  onOpenChange={(open) => {
                    if (!open) {
                      const previous = settingsReturn.current;
                      navigate(previous.path);
                      window.requestAnimationFrame(() => {
                        if (window.location.pathname !== previous.path) return;
                        if (
                          previous.trigger?.isConnected &&
                          !previous.trigger.closest('[hidden], [inert]')
                        ) {
                          previous.trigger.focus({ preventScroll: true });
                          if (document.activeElement === previous.trigger) return;
                        }
                        const composer =
                          previous.path === '/'
                            ? document.querySelector<HTMLElement>(
                                '.composer-editor[contenteditable="true"]',
                              )
                            : null;
                        (composer ?? document.getElementById('workspace'))?.focus({
                          preventScroll: true,
                        });
                      });
                    }
                  }}
                  onReplayOnboarding={
                    import.meta.env?.DEV === true && !desktopSettingsAvailable()
                      ? () => navigate('/onboarding?replay=1')
                      : undefined
                  }
                />
              )
            }
            onFeedback={openFeedback}
            onDismissFeedbackDiscovery={
              feedbackDiscovery && !feedbackOpen && !settingsOpen
                ? dismissFeedbackDiscovery
                : undefined
            }
          />
        </>
      )}
      {(feedbackMounted || feedbackOpen) && (
        <Suspense fallback={null}>
          <FeedbackDialog
            key={session.user!.id}
            ownerId={session.user!.id}
            screenshot={feedbackScreenshot}
            onDraftCleared={draftCapture.reset}
            open={feedbackOpen}
            onOpenChange={setFeedbackOpen}
            returnFocus={() =>
              feedbackTrigger.current?.isConnected
                ? feedbackTrigger.current
                : document.getElementById('feedback-launcher')
            }
          />
        </Suspense>
      )}
    </>
  );
}
function AccountApp({
  sessionState,
  path,
  setPath,
  feedbackRequest,
  onFeedbackHandled,
}: {
  sessionState: ReturnType<typeof useSession>;
  path: string;
  setPath(path: string): void;
  feedbackRequest: number;
  onFeedbackHandled(): void;
}) {
  const { session } = sessionState;
  useEffect(() => {
    if (!sessionState.loading && (!session?.user || !session.settings)) desktopRendererReady();
  }, [sessionState.loading, session?.user, session?.settings]);
  useLayoutEffect(() => {
    if (sessionState.loading || !session?.user) return;
    const secure = /^\/payments\/[^/]+\/?$/.test(path) || path === '/browser';
    if (path === '/memory' && session.settings?.onboardingCompleted) return;
    capturePageview(
      (!session.settings?.onboardingCompleted || replayingOnboarding(path)) && !secure
        ? '/onboarding'
        : path === '/onboarding'
          ? '/'
          : (secure && (path !== '/browser' || session.capabilities.developer)) ||
              settingsPage(path) ||
              sidebarItems.some((item) => item.path === path) ||
              botIdOf(path) ||
              preparedWorkId(path)
            ? path
            : '/not-found',
    );
  }, [path, sessionState.loading, session]);
  useEffect(() => {
    if (sessionState.loading || !session?.user || !session.settings) return;
    const secure = /^\/payments\/[^/]+\/?$/.test(path) || path === '/browser';
    const next =
      !session.settings.onboardingCompleted && !secure
        ? '/onboarding'
        : path === '/onboarding' && !replayingOnboarding(path)
          ? '/'
          : null;
    if (next && next !== path) {
      window.history.replaceState(null, '', next);
      setPath(next);
    }
  }, [sessionState.loading, session?.user?.id, session?.settings?.onboardingCompleted, path]);
  if (sessionState.locked)
    if (!desktopSettingsAvailable()) return <ServerAccess onConnected={sessionState.refresh} />;
    else
      return (
        <main className="initial-loading">
          <Notice>
            {path !== '/'
              ? 'This page needs an updated desktop app or a fresh connection.'
              : 'Nod could not confirm your desktop session.'}
          </Notice>
          <div className="notice-actions">
            {path !== '/' && (
              <Button
                variant="outline"
                onClick={() => {
                  window.history.replaceState(null, '', '/');
                  setPath('/');
                  void sessionState.refresh();
                }}
              >
                Back to chat
              </Button>
            )}
            <Button variant="outline" onClick={() => void sessionState.refresh()}>
              Try again
            </Button>
          </div>
        </main>
      );
  if (sessionState.loading) return <SetupProgress title="Opening Nod…" />;
  if (!session?.user || !session.settings)
    return (
      <main className="initial-loading">
        <Notice>{sessionState.error || 'Nod could not be opened.'}</Notice>
        <Button variant="outline" onClick={() => void sessionState.refresh()}>
          Try again
        </Button>
      </main>
    );
  const key = `${session.user.id}:${sessionState.epoch}`;
  return (
    <AuthenticatedApp
      key={key}
      path={path === '/onboarding' && !replayingOnboarding(path) ? '/' : path}
      session={session}
      saving={sessionState.mutating}
      onAccountUpdate={sessionState.update}
      feedbackRequest={feedbackRequest}
      onFeedbackHandled={onFeedbackHandled}
    />
  );
}

export function App({ sessionState }: { sessionState: ReturnType<typeof useSession> }) {
  const [path, setPath] = useState(window.location.pathname);
  const [feedbackRequest, setFeedbackRequest] = useState(0);
  const [updating, setUpdating] = useState(false);
  useEffect(() => {
    let received = false;
    const stop = subscribeDesktopStatus((status) => {
      received = true;
      setUpdating(status.phase === 'updating');
    });
    void desktopStatus()
      ?.then((status) => {
        if (!received) setUpdating(status.phase === 'updating');
      })
      .catch(() => {});
    return stop;
  }, []);
  useLayoutEffect(() => {
    return subscribeNavigation(() => setPath(window.location.pathname));
  }, []);
  const sessionReady = !sessionState.loading && Boolean(sessionState.session?.user);
  useEffect(() => {
    if (!sessionReady) return;
    return onFeedbackRequested(() => {
      if (/^\/privacy\/?$/.test(window.location.pathname)) navigate('/');
      setFeedbackRequest((value) => value + 1);
    });
  }, [sessionReady]);
  return (
    <>
      {desktopSettingsAvailable() && <div className="desktop-titlebar" aria-hidden="true" />}
      {updating ? (
        <SetupProgress title="Updating Nod…" description="Nod reopens when it’s done." />
      ) : /^\/privacy\/?$/.test(path) ? (
        <Suspense fallback={null}>
          <Privacy />
        </Suspense>
      ) : (
        <AccountApp
          sessionState={sessionState}
          path={path}
          setPath={setPath}
          feedbackRequest={feedbackRequest}
          onFeedbackHandled={() => setFeedbackRequest(0)}
        />
      )}
      {desktopSettingsAvailable() && !updating && (
        <div className="desktop-toasts">
          {desktopRuntimeAvailable() && <ComputerNotice />}
          {desktopRuntimeAvailable() && <SleepNotice />}
          <DesktopUpdateToast />
        </div>
      )}
    </>
  );
}
