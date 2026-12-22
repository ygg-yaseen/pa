import { createContext, useContext } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useGet } from '../../api.ts';
import { Loading } from '../../ui.tsx';
import { Cards } from './Cards.tsx';
import { Dashboard } from './Dashboard.tsx';
import { Import } from './Import.tsx';
import { StatementPage } from './StatementPage.tsx';
import { Statements } from './Statements.tsx';
import { Transactions } from './Transactions.tsx';
import { base, type Meta } from './types.ts';

const Ctx = createContext<Meta & { reload: () => Promise<void> }>(null!);
export const useMeta = () => useContext(Ctx);

export default function CreditCard() {
  const { data, error, reload } = useGet<Meta>(`${base}/meta`);
  if (!data) return <Loading error={error} />;
  return (
    <Ctx.Provider value={{ ...data, reload }}>
      <nav className="tabs" aria-label="Credit Card">
        {([['', 'Dashboard'], ['transactions', 'Transactions'], ['statements', 'Statements'], ['cards', 'Cards'], ['import', 'Import']] as const).map(([to, label]) => (
          <NavLink key={to} to={to ? `/credit-card/${to}` : '/credit-card'} end={!to}>{label}</NavLink>))}
      </nav>
      <Routes>
        <Route index element={<Dashboard />} />
        <Route path="transactions" element={<Transactions />} />
        <Route path="statements" element={<Statements />} />
        <Route path="statements/:id" element={<StatementPage />} />
        <Route path="cards" element={<Cards />} />
        <Route path="import" element={<Import />} />
        <Route path="*" element={<Navigate to="/credit-card" replace />} />
      </Routes>
    </Ctx.Provider>
  );
}
