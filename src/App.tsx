import { AlertCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CharacterModal } from './components/CharacterModal';
import { ChatComposer } from './components/ChatComposer';
import { ChatHeader } from './components/ChatHeader';
import { DiagnosticActions } from './components/DiagnosticActions';
import { GroupChatModal } from './components/GroupChatModal';
import { LorebookModal } from './components/LorebookModal';
import { MemoryDrawer } from './components/MemoryDrawer';
import { MessageList } from './components/MessageList';
import { PromptInspectorModal } from './components/PromptInspectorModal';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { applyDisplaySettingsToRoot } from './services/readingStyle';
import { useTavernStore } from './store/useTavernStore';
import type { Character, Chat } from './types';

const DESKTOP_SIDEBAR_STORAGE_KEY = 'litetavern.desktopSidebarOpen';

function readInitialDesktopSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(DESKTOP_SIDEBAR_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export default function App() {
  const { initialized, init, settings, errorBanner, lastChatErrorDiagnostic, clearError } =
    useTavernStore();

  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(readInitialDesktopSidebarOpen);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('provider');
  const [focusMemoryPrompts, setFocusMemoryPrompts] = useState(false);
  const [promptInspectorOpen, setPromptInspectorOpen] = useState(false);
  const [lorebookOpen, setLorebookOpen] = useState(false);
  const [characterModalOpen, setCharacterModalOpen] = useState(false);
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroupChat, setEditingGroupChat] = useState<Chat | null>(null);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    applyDisplaySettingsToRoot(settings.display);
  }, [settings.display]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DESKTOP_SIDEBAR_STORAGE_KEY, String(desktopSidebarOpen));
    } catch {
      // 忽略無痕模式或受限環境的 storage 寫入例外
    }
  }, [desktopSidebarOpen]);

  const openSettings = (tab: SettingsTab = 'provider', jumpToMemoryPrompts = false) => {
    setSettingsTab(tab);
    setFocusMemoryPrompts(jumpToMemoryPrompts);
    setSettingsOpen(true);
  };

  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        正在載入 LiteTavern 本機資料庫…
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Sidebar
        desktopOpen={desktopSidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseDesktop={() => setDesktopSidebarOpen(false)}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onOpenNewCharacter={() => {
          setEditingCharacter(null);
          setCharacterModalOpen(true);
        }}
        onEditCharacter={(char) => {
          setEditingCharacter(char);
          setCharacterModalOpen(true);
        }}
        onOpenNewGroup={() => {
          setEditingGroupChat(null);
          setGroupModalOpen(true);
        }}
        onEditGroup={(chat) => {
          setEditingGroupChat(chat);
          setGroupModalOpen(true);
        }}
        onOpenLorebook={() => setLorebookOpen(true)}
        onOpenSettings={openSettings}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ChatHeader
          desktopSidebarOpen={desktopSidebarOpen}
          mobileSidebarOpen={mobileSidebarOpen}
          memoryDrawerOpen={memoryDrawerOpen}
          onToggleDesktopSidebar={() => setDesktopSidebarOpen((v) => !v)}
          onToggleMobileSidebar={() => setMobileSidebarOpen((v) => !v)}
          onToggleMemoryDrawer={() => setMemoryDrawerOpen((v) => !v)}
          onOpenPromptInspector={() => setPromptInspectorOpen(true)}
          onOpenSettings={() => openSettings('provider')}
          onEditGroup={(chat) => {
            setEditingGroupChat(chat);
            setGroupModalOpen(true);
          }}
        />

        {errorBanner && (
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-2.5 border-b border-[var(--danger)]/35 bg-[var(--danger)]/10 px-3 py-2.5 text-sm text-[var(--danger)] sm:px-4"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{errorBanner}</span>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {lastChatErrorDiagnostic && (
                <DiagnosticActions report={lastChatErrorDiagnostic} />
              )}
              <button
                type="button"
                onClick={clearError}
                aria-label="關閉錯誤通知"
                className="shrink-0 rounded p-1 hover:bg-[var(--danger)]/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <MessageList />
        <ChatComposer />
      </main>

      <MemoryDrawer
        open={memoryDrawerOpen}
        onClose={() => setMemoryDrawerOpen(false)}
        onOpenMemoryPrompts={() => openSettings('memory', true)}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        focusMemoryPrompts={focusMemoryPrompts}
        onClose={() => {
          setSettingsOpen(false);
          setFocusMemoryPrompts(false);
        }}
      />

      <CharacterModal
        open={characterModalOpen}
        character={editingCharacter}
        onClose={() => setCharacterModalOpen(false)}
      />

      <PromptInspectorModal
        open={promptInspectorOpen}
        onClose={() => setPromptInspectorOpen(false)}
      />

      <LorebookModal open={lorebookOpen} onClose={() => setLorebookOpen(false)} />

      <GroupChatModal
        open={groupModalOpen}
        editingChat={editingGroupChat}
        onClose={() => setGroupModalOpen(false)}
      />
    </div>
  );
}
