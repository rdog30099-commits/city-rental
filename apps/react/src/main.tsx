import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { homeFor, runEventStream, type ServerEvent } from '../../../packages/shared/src/index.ts';
import { Router } from './router.tsx';
import { SessionProvider, useSession } from './session.tsx';
import { LoginPage, useRoutes } from './pages.tsx';

function App() {
  const { user, token, api, signOut } = useSession();
  const [last, setLast] = useState<ServerEvent | null>(null);
  const [online, setOnline] = useState(true);
  const cursor = useRef(0);
  useEffect(() => {
    if (!token) return;
    const ac = new AbortController(); // подписка отменяется при размонтировании и выходе
    api.snapshot().then((s) => { cursor.current = s.cursor; });
    void runEventStream({
      getToken: () => token, getCursor: () => cursor.current, signal: ac.signal,
      onEvent: (e) => { cursor.current = e.eventId; setLast(e); },
      onReset: async (c) => { cursor.current = c; setLast({ eventId: c, entityId: '*', version: 0, type: 'request.noted', locationId: '', ownerId: '', status: 'pending', at: '' }); },
      onStatus: (s) => setOnline(s === 'open'),
    });
    return () => ac.abort();
  }, [token, api]);
  const routes = useRoutes(last);
  if (!user) return <LoginPage />;
  if (user.role !== 'organizer') {
    return (
      <main>
        <h1>Нет доступа</h1>
        <p>Этот кабинет для организатора, а вы вошли как «{user.name}» ({user.role === 'dispatcher' ? 'диспетчер' : 'сотрудник смены'}).</p>
        <p className="row"><a href={homeFor(user.role)}>Перейти в свой кабинет</a> <button onClick={() => void signOut()}>Выйти</button></p>
      </main>
    );
  }
  return (
    <>
      <div className="statusbar" role="status" aria-live="polite">{user.name} · {online ? 'на связи' : 'нет связи — данные могут быть неактуальны'} <button onClick={() => void signOut()}>Выйти</button></div>
      {routes}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><Router><SessionProvider><App /></SessionProvider></Router></StrictMode>,
);
