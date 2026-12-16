import { useCallback, useEffect, useState } from 'react';
import type { HubPage } from '../shared/types';
import { Sidebar, TopBar } from './components/Sidebar';
import { Spinner } from './components/ui';
import { useAppData, useEngineStatus, vf } from './lib/bridge';
import { DictionaryPage } from './pages/DictionaryPage';
import { HomePage } from './pages/HomePage';
import { ModelsPage } from './pages/ModelsPage';
import { PlaygroundPage } from './pages/PlaygroundPage';
import { SettingsPage } from './pages/SettingsPage';
import { SnippetsPage } from './pages/SnippetsPage';
import { StylesPage } from './pages/StylesPage';

export default function App() {
  const [page, setPage] = useState<HubPage>('home');
  const data = useAppData();
  const status = useEngineStatus();

  useEffect(() => vf().window.onNavigate(setPage), []);
  const navigate = useCallback((p: HubPage) => setPage(p), []);

  return (
    <div className="flex h-full flex-col bg-shell">
      <TopBar status={status} />
      <div className="flex min-h-0 flex-1">
        <Sidebar page={page} onNavigate={navigate} status={status} data={data} />
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-tl-2xl border-l border-t border-white/[0.08] bg-canvas">
          <div className="min-h-0 flex-1 overflow-y-auto">
          <div key={page} className="mx-auto max-w-[1080px] px-10 pb-14 pt-10 animate-fade-up">
            {!data ? (
              <div className="grid h-64 place-items-center">
                <Spinner />
              </div>
            ) : page === 'home' ? (
              <HomePage data={data} status={status} onNavigate={navigate} />
            ) : page === 'dictionary' ? (
              <DictionaryPage data={data} />
            ) : page === 'snippets' ? (
              <SnippetsPage data={data} />
            ) : page === 'styles' ? (
              <StylesPage data={data} />
            ) : page === 'playground' ? (
              <PlaygroundPage data={data} status={status} />
            ) : page === 'models' ? (
              <ModelsPage data={data} status={status} />
            ) : (
              <SettingsPage data={data} status={status} />
            )}
          </div>
        </div>
        </main>
      </div>
    </div>
  );
}
