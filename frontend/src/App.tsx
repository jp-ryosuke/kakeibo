import { useEffect, useMemo, useState } from 'react';

type Transaction = {
  id: number;
  transaction_date: string;
  description: string;
  amount: number;
  kind: 'expense' | 'income';
  balance: number | null;
  memo: string | null;
  label: string | null;
};
type Notice = { text: string; type: 'success' | 'error' };
const api = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080';
const yen = (amount: number) => `¥${amount.toLocaleString('ja-JP')}`;

async function responseData(response: Response) {
  const text = await response.text();
  if (!text) return {};
  try { return JSON.parse(text); }
  catch { return { message: text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() }; }
}

export default function App() {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [years, setYears] = useState<string[]>([]);
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [kind, setKind] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    fetch(`${api}/api/transactions`).then(async response => {
      if (!response.ok) throw new Error((await responseData(response)).message || '取引の取得に失敗しました');
      return response.json() as Promise<Transaction[]>;
    }).then(data => setYears([...new Set(data.map(row => row.transaction_date.slice(0, 4)))].sort().reverse()))
      .catch(error => setNotice({ text: error instanceof Error ? error.message : 'API に接続できません', type: 'error' }));
  }, [reload]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (year) params.set('year', year);
    if (month) params.set('month', month);
    if (kind) params.set('kind', kind);
    setLoading(true);
    fetch(`${api}/api/transactions?${params}`).then(async response => {
      if (!response.ok) throw new Error((await responseData(response)).message || '取引の取得に失敗しました');
      return response.json() as Promise<Transaction[]>;
    }).then(setRows).catch(error => setNotice({ text: error instanceof Error ? error.message : '取引の取得に失敗しました', type: 'error' }))
      .finally(() => setLoading(false));
  }, [year, month, kind, reload]);

  const totals = useMemo(() => rows.reduce((result, row) => {
    result[row.kind] += row.amount;
    return result;
  }, { expense: 0, income: 0 }), [rows]);

  async function upload(file?: File) {
    if (!file) return;
    setUploading(true);
    setNotice(null);
    const body = new FormData();
    body.append('file', file);
    try {
      const response = await fetch(`${api}/api/transactions/upload`, { method: 'POST', body });
      const data = await responseData(response);
      if (!response.ok) throw new Error(data.message || data.error || `アップロードに失敗しました（HTTP ${response.status}）`);
      setNotice({ text: `${data.inserted ?? 0} 件の取引を取り込みました`, type: 'success' });
      setYear(''); setMonth(''); setKind(''); setReload(value => value + 1);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'アップロードに失敗しました', type: 'error' });
    } finally { setUploading(false); }
  }

  return <div className="app-shell">
    <nav className="topbar"><a className="brand" href="#"><span className="brand-mark">¥</span><span>kakeibo</span></a><span className="topbar-note">YOUR MONEY, IN BALANCE</span></nav>
    <main>
      {notice && <div className={`notice ${notice.type}`} role="status"><span className="notice-dot"/>{notice.text}<button aria-label="閉じる" onClick={() => setNotice(null)}>×</button></div>}

      <section className="summary-grid" aria-label="集計">
        <article className="summary-card expense-card"><div className="summary-label"><span className="summary-icon">↗</span>支出合計</div><p className="summary-value">{yen(totals.expense)}</p><span className="summary-caption">選択中の取引</span></article>
        <article className="summary-card income-card"><div className="summary-label"><span className="summary-icon">↙</span>収入合計</div><p className="summary-value">{yen(totals.income)}</p><span className="summary-caption">選択中の取引</span></article>
        <article className="summary-card balance-card"><div className="summary-label"><span className="summary-icon">＝</span>収支</div><p className={`summary-value ${totals.income - totals.expense < 0 ? 'negative' : ''}`}>{totals.income - totals.expense < 0 ? '−' : ''}{yen(Math.abs(totals.income - totals.expense))}</p><span className="summary-caption">収入 − 支出</span></article>
      </section>

      <section className="transactions-card">
        <div className="section-heading"><div><p className="eyebrow">HISTORY</p><h2>取引履歴</h2></div><div className="heading-actions"><label className={`upload-button ${uploading ? 'is-loading' : ''}`}><span className="upload-icon">↑</span>{uploading ? '読み込み中…' : 'CSVを取り込む'}<input type="file" accept=".csv,text/csv" disabled={uploading} onChange={event => { upload(event.target.files?.[0]); event.currentTarget.value = ''; }}/></label><span className="count-pill">{rows.length} 件</span></div></div>
        <div className="filter-bar">
          <div className="filter-title"><span className="filter-symbol">☷</span>絞り込み</div>
          <label><span>年</span><select value={year} onChange={event => setYear(event.target.value)}><option value="">すべて</option>{years.map(value => <option key={value} value={value}>{value}年</option>)}</select></label>
          <label><span>月</span><select value={month} onChange={event => setMonth(event.target.value)}><option value="">すべて</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}月</option>)}</select></label>
          <label><span>種別</span><select value={kind} onChange={event => setKind(event.target.value)}><option value="">すべて</option><option value="expense">支出</option><option value="income">収入</option></select></label>
          {(year || month || kind) && <button className="clear-filters" onClick={() => { setYear(''); setMonth(''); setKind(''); }}>リセット</button>}
        </div>
        <div className="table-scroll"><table><thead><tr><th>日付</th><th>内容</th><th>ラベル</th><th>種別</th><th className="numeric">金額</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}><td className="date-cell">{row.transaction_date.replaceAll('-', '.')}</td><td><span className="description">{row.description}</span>{row.memo && <span className="memo">{row.memo}</span>}</td><td>{row.label ? <span className="category-tag">{row.label}</span> : <span className="subtle">—</span>}</td><td><span className={`kind-tag ${row.kind}`}><i/>{row.kind === 'expense' ? '支出' : '収入'}</span></td><td className={`numeric money ${row.kind}`}>{row.kind === 'expense' ? '−' : '+'}{yen(row.amount)}</td></tr>)}</tbody>
        </table>
        {!loading && rows.length === 0 && <div className="empty-state"><div className="empty-icon">↗</div><h3>取引はまだありません</h3><p>CSV を取り込むと、ここに取引履歴が表示されます。</p><label className="empty-upload">CSVを取り込む<input type="file" accept=".csv,text/csv" onChange={event => { upload(event.target.files?.[0]); event.currentTarget.value = ''; }}/></label></div>}
        {loading && <div className="loading-state"><span className="spinner"/>取引を読み込んでいます</div>}
        </div>
        <div className="table-footer">表示中 <strong>{rows.length}</strong> 件<span>・</span> CSV データは取り込み後に破棄されます</div>
      </section>
      <footer>シンプルに記録して、毎日にゆとりを。<span>家計簿</span></footer>
    </main>
  </div>;
}
