import { useEffect, useState } from 'react';

type Transaction = { id: number; transaction_date: string; description: string; amount: number; kind: 'expense' | 'income' };
const api = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080';

export default function App() {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [year, setYear] = useState(''); const [month, setMonth] = useState(''); const [kind, setKind] = useState('');
  const [message, setMessage] = useState(''); const [reload, setReload] = useState(0);
  useEffect(() => {
    const params = new URLSearchParams(); if (year) params.set('year', year); if (month) params.set('month', month); if (kind) params.set('kind', kind);
    fetch(`${api}/api/transactions?${params}`).then(r => { if (!r.ok) throw new Error('取引の取得に失敗しました'); return r.json(); }).then(setRows).catch(e => setMessage(e.message));
  }, [year, month, kind, reload]);
  async function upload(file?: File) {
    if (!file) return;
    const body = new FormData(); body.append('file', file);
    try { const response = await fetch(`${api}/api/transactions/upload`, { method: 'POST', body }); const data = await response.json(); if (!response.ok) throw new Error(data.message ?? 'アップロードに失敗しました'); setMessage(`${data.inserted} 件を登録しました`); setReload(x => x + 1); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'アップロードに失敗しました'); }
  }
  return <main><header><div><p className="eyebrow">PERSONAL FINANCE</p><h1>家計簿</h1><p className="muted">支出と収入を、ひとつの場所で管理。</p></div><label className="upload">CSVをアップロード<input type="file" accept=".csv,text/csv" onChange={e => upload(e.target.files?.[0])}/></label></header>
    {message && <p className="message">{message}</p>}
    <section className="filters"><label>年<select value={year} onChange={e => setYear(e.target.value)}><option value="">すべて</option>{Array.from(new Set(rows.map(r => r.transaction_date.slice(0,4)))).sort().reverse().map(y => <option key={y}>{y}</option>)}</select></label><label>月<select value={month} onChange={e => setMonth(e.target.value)}><option value="">すべて</option>{Array.from({length:12},(_,i)=><option key={i+1} value={i+1}>{i+1}月</option>)}</select></label><label>種別<select value={kind} onChange={e => setKind(e.target.value)}><option value="">すべて</option><option value="expense">支出</option><option value="income">収入</option></select></label></section>
    <section className="panel"><div className="panel-head"><h2>取引一覧</h2><span>{rows.length} 件</span></div><div className="table-wrap"><table><thead><tr><th>日付</th><th>内容</th><th>種別</th><th className="right">金額</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{r.transaction_date}</td><td>{r.description}</td><td><span className={`badge ${r.kind}`}>{r.kind === 'expense' ? '支出' : '収入'}</span></td><td className={`right amount ${r.kind}`}>{r.kind === 'expense' ? '−' : '+'}¥{r.amount.toLocaleString('ja-JP')}</td></tr>)}</tbody></table>{rows.length===0 && <p className="empty">取引はまだありません。CSVをアップロードしてください。</p>}</div></section>
  </main>;
}
