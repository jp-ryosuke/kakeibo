import { useEffect, useMemo, useRef, useState } from 'react';

type Transaction = {
  id: number;
  transaction_date: string;
  description: string;
  amount: number;
  kind: 'expense' | 'income' | 'transfer' | 'points' | 'points_expired' | 'refund';
  balance: number | null;
  memo: string | null;
  label: string | null;
};
type Notice = { text: string; type: 'success' | 'error' };
type ChartBucket = { key: string; label: string; expense: number; income: number };
type Provider = 'smbc' | 'paypay';
type UploadPreview = { start_date: string; end_date: string; rows: number; file_ranges: { start_date: string; end_date: string }[] };
type PendingUpload = { files: File[]; preview: UploadPreview };
const api = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080';
const yen = (amount: number) => `¥${amount.toLocaleString('ja-JP')}`;
const compactYen = (amount: number) => `¥${new Intl.NumberFormat('ja-JP', { notation: 'compact', maximumFractionDigits: 1 }).format(amount)}`;

function hasDateGap(ranges: UploadPreview['file_ranges']) {
  const sorted = [...ranges].sort((left, right) => left.start_date.localeCompare(right.start_date));
  let coveredThrough = '';
  for (const range of sorted) {
    if (coveredThrough) {
      const nextDate = new Date(`${coveredThrough}T00:00:00Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      if (range.start_date > nextDate.toISOString().slice(0, 10)) return true;
    }
    if (range.end_date > coveredThrough) coveredThrough = range.end_date;
  }
  return false;
}

async function responseData(response: Response) {
  const text = await response.text();
  if (!text) return {};
  try { return JSON.parse(text); }
  catch { return { message: text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() }; }
}

export default function App() {
  const [provider, setProvider] = useState<Provider>('smbc');
  const [allRows, setAllRows] = useState<Transaction[]>([]);
  const [years, setYears] = useState<string[]>([]);
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [kind, setKind] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortField, setSortField] = useState<'date' | 'amount'>('date');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const [reload, setReload] = useState(0);
  const latestMonthInitialized = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setAllRows([]);
    setYears([]);
    fetch(`${api}/api/${provider}/transactions`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error((await responseData(response)).message || '取引の取得に失敗しました');
      return response.json() as Promise<Transaction[]>;
    }).then(data => {
      setAllRows(data);
      setYears([...new Set(data.map(row => row.transaction_date.slice(0, 4)))].sort().reverse());
      if (!latestMonthInitialized.current) {
        const latestDate = data.reduce((latest, row) => row.transaction_date > latest ? row.transaction_date : latest, '');
        if (latestDate) {
          setYear(latestDate.slice(0, 4));
          setMonth(String(Number(latestDate.slice(5, 7))));
        }
        latestMonthInitialized.current = true;
      }
    }).catch(error => {
      if (error instanceof Error && error.name === 'AbortError') return;
      setNotice({ text: error instanceof Error ? error.message : '取引の取得に失敗しました', type: 'error' });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [provider, reload]);

  const rows = useMemo(() => allRows.filter(row =>
    (!year || row.transaction_date.startsWith(`${year}-`)) &&
    (!month || row.transaction_date.slice(5, 7) === month.padStart(2, '0')) &&
    (!fromDate || row.transaction_date >= fromDate) &&
    (!toDate || row.transaction_date <= toDate) &&
    (!kind || row.kind === kind)
  ), [allRows, year, month, fromDate, toDate, kind]);

  const topExpenses = useMemo(() => allRows.filter(row =>
    row.kind === 'expense' &&
    (!year || row.transaction_date.startsWith(`${year}-`)) &&
    (!month || row.transaction_date.slice(5, 7) === month.padStart(2, '0')) &&
    (!fromDate || row.transaction_date >= fromDate) &&
    (!toDate || row.transaction_date <= toDate)
  ).sort((left, right) => right.amount - left.amount || right.transaction_date.localeCompare(left.transaction_date)).slice(0, 10), [allRows, year, month, fromDate, toDate]);

  const totals = useMemo(() => rows.reduce((result, row) => {
    if (row.kind === 'expense') result.expense += row.amount;
    if (row.kind === 'income') result.income += row.amount;
    if (row.kind === 'transfer') result.charge += row.amount;
    if (row.kind === 'points') result.points += row.amount;
    return result;
  }, { expense: 0, income: 0, charge: 0, points: 0 }), [rows]);
  const kindLabels: Record<Transaction['kind'], string> = provider === 'paypay'
    ? { expense: '支出', income: '収入', transfer: 'チャージ', points: 'ポイント付与', points_expired: 'ポイント失効', refund: '返金' }
    : { expense: '支出', income: '収入', transfer: '振替', points: 'ポイント', points_expired: 'ポイント失効', refund: '返金' };
  const selectedRange = [year && `${year}年`, month && `${month}月`, fromDate && `${fromDate}以降`, toDate && `${toDate}まで`, kind && kindLabels[kind as Transaction['kind']]].filter(Boolean).join('・') || '全期間';
  const selectedPeriod = [year && `${year}年`, month && `${month}月`, fromDate && `${fromDate}以降`, toDate && `${toDate}まで`].filter(Boolean).join('・') || '全期間';

  const chartData = useMemo(() => {
    const buckets = new Map<string, ChartBucket>();
    const byDay = Boolean((year && month) || fromDate || toDate);
    for (const row of rows) {
      if (row.kind !== 'expense' && row.kind !== 'income') continue;
      const date = row.transaction_date;
      const key = byDay ? date : date.slice(0, 7);
      const bucket = buckets.get(key) ?? {
        key,
        label: byDay ? (year && month ? `${date.slice(8, 10)}日` : `${date.slice(5, 7)}.${date.slice(8, 10)}`) : `${date.slice(0, 4)}.${date.slice(5, 7)}`,
        expense: 0,
        income: 0,
      };
      bucket[row.kind] += row.amount;
      buckets.set(key, bucket);
    }
    return [...buckets.values()].sort((left, right) => left.key.localeCompare(right.key));
  }, [rows, year, month, fromDate, toDate]);

  const sortedRows = useMemo(() => [...rows].sort((left, right) => {
    const order = sortDirection === 'asc' ? 1 : -1;
    const primary = sortField === 'date'
      ? left.transaction_date.localeCompare(right.transaction_date)
      : left.amount - right.amount;
    return primary * order || right.transaction_date.localeCompare(left.transaction_date);
  }), [rows, sortField, sortDirection]);

  function toggleSort(field: 'date' | 'amount') {
    if (sortField === field) setSortDirection(direction => direction === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortDirection('desc'); }
  }

  function selectProvider(nextProvider: Provider) {
    if (nextProvider === provider) return;
    setProvider(nextProvider);
    setYear(''); setMonth(''); setFromDate(''); setToDate(''); setKind('');
    setNotice(null);
    latestMonthInitialized.current = false;
  }

  const chartMax = Math.max(1, ...chartData.flatMap(bucket => [bucket.expense, bucket.income]));
  const chartWidth = Math.max(720, chartData.length * 62);
  const chartHeight = 250;
  const chartPlot = { left: 66, right: 16, top: 16, bottom: 40 };
  const plotWidth = chartWidth - chartPlot.left - chartPlot.right;
  const plotHeight = chartHeight - chartPlot.top - chartPlot.bottom;
  const barSlot = chartData.length ? plotWidth / chartData.length : plotWidth;
  const barWidth = Math.min(18, barSlot * 0.28);
  const chartLabelStep = Math.max(1, Math.ceil(chartData.length / 12));

  async function previewUpload(selectedFiles: FileList | null) {
    const files = Array.from(selectedFiles ?? []);
    if (files.length === 0) return;
    setUploading(true);
    setNotice(null);
    try {
      const body = new FormData();
      files.forEach(file => body.append('file', file));
      const response = await fetch(`${api}/api/${provider}/transactions/preview`, { method: 'POST', body });
      const data = await responseData(response);
      if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
      if (typeof data.start_date !== 'string' || typeof data.end_date !== 'string' || typeof data.rows !== 'number' || !Array.isArray(data.file_ranges)) {
        throw new Error('取り込み期間の確認結果を読み取れませんでした');
      }
      setPendingUpload({ files, preview: data as UploadPreview });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'CSV の確認に失敗しました', type: 'error' });
    } finally { setUploading(false); }
  }

  async function confirmUpload() {
    if (!pendingUpload) return;
    const { files, preview } = pendingUpload;
    setUploading(true);
    setPendingUpload(null);
    setNotice(null);
    try {
      const body = new FormData();
      files.forEach(file => body.append('file', file));
      const response = await fetch(`${api}/api/${provider}/transactions/upload`, { method: 'POST', body });
      const data = await responseData(response);
      if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
      latestMonthInitialized.current = false;
      setYear(''); setMonth(''); setFromDate(''); setToDate(''); setKind(''); setReload(value => value + 1);
      const importedRows = data.inserted ?? preview.rows;
      setNotice({ text: `${provider === 'smbc' ? 'SMBC' : 'PayPay'} の ${preview.start_date}〜${preview.end_date}（${importedRows} 件）を取り込みました`, type: 'success' });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'アップロードに失敗しました', type: 'error' });
    } finally { setUploading(false); }
  }

  function cancelUpload() {
    setPendingUpload(null);
  }

  return <div className="app-shell">
    <nav className="topbar"><a className="brand" href="#"><span className="brand-mark">¥</span><span>kakeibo</span></a><span className="topbar-note">YOUR MONEY, IN BALANCE</span></nav>
    <main className={provider === 'paypay' ? 'paypay-view' : 'smbc-view'}>
      {notice && <div className={`notice ${notice.type}`} role="status"><span className="notice-dot"/>{notice.text}<button aria-label="閉じる" onClick={() => setNotice(null)}>×</button></div>}

      {pendingUpload && <div className="upload-confirm-backdrop"><section className="upload-confirm" role="dialog" aria-modal="true" aria-labelledby="upload-confirm-title"><p className="eyebrow">IMPORT RANGE</p><h2 id="upload-confirm-title">取り込み内容を確認</h2><p><strong>{provider === 'smbc' ? 'SMBC' : 'PayPay'}</strong> の既存データを、選択した CSV の期間で上書きします。</p><dl><div><dt>対象期間</dt><dd>{pendingUpload.preview.start_date} 〜 {pendingUpload.preview.end_date}</dd></div><div><dt>明細数</dt><dd>{pendingUpload.preview.rows.toLocaleString('ja-JP')} 件</dd></div><div><dt>ファイル数</dt><dd>{pendingUpload.files.length} 件</dd></div></dl>{hasDateGap(pendingUpload.preview.file_ranges) ? <p className="confirm-warning">選択したファイルの間に期間の空白があります。空白期間も含め、表示した対象期間内の既存データを置き換えます。</p> : <p className="confirm-warning">表示した期間内の既存データは、今回の CSV の内容に置き換わります。</p>}<div className="confirm-actions"><button type="button" className="cancel-upload" onClick={cancelUpload}>キャンセル</button><button type="button" className="confirm-upload" onClick={confirmUpload}>この内容で取り込む</button></div></section></div>}

      <div className="provider-tabs" role="tablist" aria-label="金融サービス">
        <button id="provider-smbc" role="tab" disabled={uploading || Boolean(pendingUpload)} aria-selected={provider === 'smbc'} className={provider === 'smbc' ? 'active' : ''} onClick={() => selectProvider('smbc')}>SMBC</button>
        <button id="provider-paypay" role="tab" disabled={uploading || Boolean(pendingUpload)} aria-selected={provider === 'paypay'} className={provider === 'paypay' ? 'active' : ''} onClick={() => selectProvider('paypay')}>PayPay</button>
      </div>

      <section className="top-controls">
        <label className={`upload-button controls-upload-button ${uploading ? 'is-loading' : ''}`}><span className="upload-icon">↑</span>{uploading ? 'CSV を確認中…' : 'CSV アップロード (複数選択可)'}<input type="file" accept=".csv,text/csv" multiple disabled={uploading || Boolean(pendingUpload)} onChange={event => { previewUpload(event.currentTarget.files); event.currentTarget.value = ''; }}/></label>
        <div className="filter-panel"><div className="filter-bar">
          <div className="filter-title"><span className="filter-symbol">☷</span>絞り込み</div>
          <label><span>年</span><select value={year} onChange={event => setYear(event.target.value)}><option value="">すべて</option>{years.map(value => <option key={value} value={value}>{value}年</option>)}</select></label>
          <label><span>月</span><select value={month} onChange={event => setMonth(event.target.value)}><option value="">すべて</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}月</option>)}</select></label>
          <label><span>開始日</span><input type="date" value={fromDate} onChange={event => setFromDate(event.target.value)}/></label>
          <label><span>終了日</span><input type="date" value={toDate} onChange={event => setToDate(event.target.value)}/></label>
          <label><span>種別</span><select value={kind} onChange={event => setKind(event.target.value)}><option value="">すべて</option><option value="expense">支出</option>{provider === 'paypay' ? <><option value="transfer">チャージ</option><option value="points">ポイント付与</option><option value="points_expired">ポイント失効</option><option value="income">収入</option><option value="refund">返金</option></> : <option value="income">収入</option>}</select></label>
          {(year || month || fromDate || toDate || kind) && <button className="clear-filters" onClick={() => { setYear(''); setMonth(''); setFromDate(''); setToDate(''); setKind(''); }}>リセット</button>}
        </div></div>
      </section>

      <section className="summary-grid" aria-label="集計">
        {provider === 'paypay' ? <>
          <article className="summary-card expense-card"><div className="summary-label"><span className="summary-icon">↗</span>支出合計</div><p className="summary-value">{yen(totals.expense)}</p><span className="summary-caption">{selectedRange}の支出</span></article>
          <article className="summary-card charge-card"><div className="summary-label"><span className="summary-icon">＋</span>チャージ合計</div><p className="summary-value">{yen(totals.charge)}</p><span className="summary-caption">{selectedRange}のチャージ</span></article>
          <article className="summary-card points-card"><div className="summary-label"><span className="summary-icon">★</span>ポイント付与合計</div><p className="summary-value">{yen(totals.points)}</p><span className="summary-caption">{selectedRange}のポイント付与</span></article>
        </> : <>
          <article className="summary-card expense-card"><div className="summary-label"><span className="summary-icon">↗</span>支出合計</div><p className="summary-value">{yen(totals.expense)}</p><span className="summary-caption">{selectedRange}の支出</span></article>
          <article className="summary-card income-card"><div className="summary-label"><span className="summary-icon">↙</span>収入合計</div><p className="summary-value">{yen(totals.income)}</p><span className="summary-caption">{selectedRange}の収入</span></article>
          <article className="summary-card balance-card"><div className="summary-label"><span className="summary-icon">＝</span>収支</div><p className={`summary-value ${totals.income - totals.expense < 0 ? 'negative' : ''}`}>{totals.income - totals.expense < 0 ? '−' : ''}{yen(Math.abs(totals.income - totals.expense))}</p><span className="summary-caption">{selectedRange}の収入 − 支出</span></article>
        </>}
      </section>

      {provider === 'smbc' && <section className="chart-card" aria-label="収入と支出のグラフ">
        <div className="chart-heading"><div><p className="eyebrow">OVERVIEW</p><h2>収入・支出の推移</h2><p className="chart-description">{year && month ? `${year}年${month}月の日ごとの合計` : '選択した期間の月ごとの合計'}</p></div><div className="chart-legend"><span><i className="legend-expense"/>支出</span><span><i className="legend-income"/>収入</span></div></div>
        {chartData.length === 0 ? <div className="chart-empty">表示できる取引がありません</div> : <div className="chart-scroll"><svg className="trend-chart" width={chartWidth} height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label="選択期間の月別収入と支出">
          {[0, 1, 2, 3, 4].map(step => {
            const y = chartPlot.top + plotHeight * (1 - step / 4);
            const tick = chartMax * step / 4;
            return <g key={step}><line x1={chartPlot.left} x2={chartWidth - chartPlot.right} y1={y} y2={y} className="chart-gridline"/><text x={chartPlot.left - 10} y={y + 4} className="chart-axis-label" textAnchor="end">{compactYen(tick)}</text></g>;
          })}
          {chartData.map((bucket, index) => {
            const center = chartPlot.left + barSlot * (index + 0.5);
            const expenseHeight = plotHeight * bucket.expense / chartMax;
            const incomeHeight = plotHeight * bucket.income / chartMax;
            const baseY = chartPlot.top + plotHeight;
            const showLabel = index % chartLabelStep === 0 || index === chartData.length - 1;
            return <g key={bucket.key}>
              <rect x={center - barWidth - 2} y={baseY - expenseHeight} width={barWidth} height={expenseHeight} rx="3" className="chart-bar-expense"><title>{bucket.label} 支出 {yen(bucket.expense)}</title></rect>
              <rect x={center + 2} y={baseY - incomeHeight} width={barWidth} height={incomeHeight} rx="3" className="chart-bar-income"><title>{bucket.label} 収入 {yen(bucket.income)}</title></rect>
              {showLabel && <text x={center} y={chartHeight - 12} className="chart-axis-label chart-date-label" textAnchor="middle">{bucket.label}</text>}
            </g>;
          })}
        </svg></div>}
      </section>}

      <section className="top-expenses-card">
        <div className="top-expenses-heading"><div><p className="eyebrow">TOP SPENDING</p><h2>支出 TOP 10</h2><p>{selectedPeriod}の金額が大きい支出</p></div><span className="count-pill">{topExpenses.length} 件</span></div>
        {topExpenses.length === 0 ? <div className="top-expenses-empty">この期間に支出はありません</div> : <ol className="top-expenses-list">{topExpenses.map((row, index) => <li key={row.id}><span className={`rank ${index < 3 ? 'top-rank' : ''}`}>{String(index + 1).padStart(2, '0')}</span><span className="top-expense-detail"><strong>{row.description}</strong><small>{row.transaction_date.replaceAll('-', '.')}　{row.label || row.memo || ''}</small></span><span className="top-expense-amount">−{yen(row.amount)}</span></li>)}</ol>}
      </section>

      <section className="transactions-card">
        <div className="section-heading"><div><p className="eyebrow">HISTORY</p><h2>取引履歴</h2></div><span className="count-pill">{rows.length} 件</span></div>
        <div className="table-scroll"><table><thead><tr><th aria-sort={sortField === 'date' ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}><button className="sort-button" onClick={() => toggleSort('date')} aria-label={`日付を${sortField === 'date' && sortDirection === 'asc' ? '降順' : '昇順'}に並べ替え`}>日付 <span>{sortField === 'date' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</span></button></th><th>内容</th><th>ラベル</th><th>種別</th><th className="numeric" aria-sort={sortField === 'amount' ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}><button className="sort-button" onClick={() => toggleSort('amount')} aria-label={`金額を${sortField === 'amount' && sortDirection === 'asc' ? '降順' : '昇順'}に並べ替え`}>金額 <span>{sortField === 'amount' ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}</span></button></th></tr></thead>
          <tbody>{sortedRows.map(row => <tr key={row.id}><td className="date-cell">{row.transaction_date.replaceAll('-', '.')}</td><td><span className="description">{row.description}</span>{row.memo && <span className="memo">{row.memo}</span>}</td><td>{row.label ? <span className="category-tag">{row.label}</span> : <span className="subtle">—</span>}</td><td><span className={`kind-tag ${row.kind}`}><i/>{kindLabels[row.kind]}</span></td><td className={`numeric money ${row.kind}`}>{row.kind === 'expense' || row.kind === 'points_expired' ? '−' : row.kind === 'income' || row.kind === 'points' || row.kind === 'refund' ? '+' : ''}{yen(row.amount)}</td></tr>)}</tbody>
        </table>
        {!loading && rows.length === 0 && <div className="empty-state"><div className="empty-icon">↗</div><h3>取引はまだありません</h3><p>CSV を取り込むと、ここに取引履歴が表示されます。</p><label className="empty-upload">CSV アップロード (複数選択可)<input type="file" accept=".csv,text/csv" multiple disabled={uploading || Boolean(pendingUpload)} onChange={event => { previewUpload(event.currentTarget.files); event.currentTarget.value = ''; }}/></label></div>}
        {loading && <div className="loading-state"><span className="spinner"/>取引を読み込んでいます</div>}
        </div>
      </section>
    </main>
  </div>;
}
