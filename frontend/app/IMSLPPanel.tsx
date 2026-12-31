'use client';

import { backendUrl } from '../lib/config';

import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { useT } from '../lib/i18n';

interface SearchResult {
  title: string;
  description: string;
  url: string;
}

interface ImportResult {
  roomId: string;
  hostToken: string;
  pdfUrl: string;
  scoreName: string;
  imslpPageUrl?: string;
}

interface Props {
  clientId: string;
  colorMode?: string;
  user: User | null;
  onImportSuccess: (data: ImportResult) => void;
  onUploadPdf?: () => void; // opens the normal PDF picker
}

const EXAMPLES = ['Für Elise', 'Pachelbel Canon', 'Moonlight Sonata', 'Vivaldi Four Seasons', 'Eine kleine Nachtmusik'];

export default function IMSLPPanel({ clientId, colorMode, user, onImportSuccess, onUploadPdf }: Props) {
  const t = useT();
  // ── Search state ───────────────────────────────────────────────────────
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // ── Import state ───────────────────────────────────────────────────────
  const [confirmed, setConfirmed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<{
    message: string;
    code?: string;
    fallbackUrl?: string;
  } | null>(null);

  // The one box takes a name to search for, or a link to import
  const value = query.trim();
  const isLink = /^https?:\/\//i.test(value) || /^(www\.)?imslp\.(org|eu)\//i.test(value);
  const isImslpLink = isLink && /imslp\.(org|eu)|imagefromindex\.org/i.test(value);
  const busy = searching || importing;
  const ready = !!value && !busy && (!isLink || (isImslpLink && confirmed));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    if (isLink) handleImport(); else handleSearch(value);
  }

  async function handleSearch(q: string) {
    if (!q || searching) return;
    setSearching(true);
    setSearchError(null);
    setResults(null);
    try {
      let res: Response;
      try {
        res = await fetch(backendUrl(`/imslp/search?q=${encodeURIComponent(q)}`));
      } catch {
        setSearchError('Could not reach our server. Check your connection.');
        return;
      }

      // Safe JSON parse — backend may return plain-text on unexpected errors
      let data: { results?: SearchResult[]; message?: string; error?: string } = {};
      try { data = await res.json(); } catch {}

      if (res.status === 429) {
        setSearchError('Too many requests — please wait a moment and try again.');
        return;
      }
      if (res.status === 502 || res.status === 504) {
        setSearchError('Could not reach IMSLP. It may be temporarily unavailable.');
        return;
      }
      if (!res.ok) {
        setSearchError(data.message || 'Could not search IMSLP.');
        return;
      }

      // Some descriptions are leftover wiki code, which helps nobody
      const list: SearchResult[] = (data.results || []).map(r => /[{}|]|\[\[/.test(r.description) ? { ...r, description: '' } : r);
      setResults(list);
      if (list.length === 0) setSearchError('No results found on IMSLP for this query.');
    } finally {
      setSearching(false);
    }
  }

  async function handleImport() {
    const url = /^https?:/i.test(value) ? value : `https://${value}`;
    if (!confirmed || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      let supabaseToken: string | null = null;
      if (user) {
        try { const { data } = await supabase.auth.getSession(); supabaseToken = data.session?.access_token ?? null; } catch {}
      }

      let res: Response;
      try {
        res = await fetch(backendUrl('/imslp/import'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileUrl: url, clientId, supabaseToken, colorMode }),
        });
      } catch {
        setImportError({ message: 'Could not reach our server. Check your connection.' });
        return;
      }

      let data: { message?: string; error?: string; finalUrl?: string } & Partial<ImportResult> = {};
      try { data = await res.json(); } catch {}

      if (res.status === 429) {
        setImportError({ message: 'Too many imports — please wait a minute and try again.' });
        return;
      }
      if (res.status === 502 || res.status === 504) {
        setImportError({ message: 'Could not reach IMSLP. It may be temporarily unavailable.' });
        return;
      }
      if (!res.ok) {
        setImportError({ message: data.message || 'Import failed.', code: data.error, fallbackUrl: data.finalUrl });
        return;
      }
      onImportSuccess(data as ImportResult);
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="im">
      {/* Three sheets of music drifting in the corner */}
      <div className="im-sheets" aria-hidden>
        {[0, 1, 2].map(n => (
          <svg key={n} viewBox="0 0 90 118">
            <rect width="90" height="118" rx="8" fill="#fff" />
            {[16, 48, 80].map((y, row) => (
              <g key={y}>
                {[0, 4, 8, 12, 16].map(d => <rect key={d} x="10" y={y + d} width="70" height="0.9" fill="var(--logo-1)" opacity="0.35" />)}
                {[20, 36, 52, 68].map((x, c) => {
                  const ny = y + [14, 8, 3, 10][(c + row + n) % 4];
                  return <g key={x} fill={c === row ? 'var(--pop)' : 'var(--logo-1)'}><ellipse cx={x} cy={ny} rx="3.4" ry="2.6" /><rect x={x + 2.4} y={ny - 12} width="1.1" height="12" /></g>;
                })}
              </g>
            ))}
          </svg>
        ))}
      </div>

      <h2>{t('Find free scores')}</h2>
      <p className="im-sub">{t('IMSLP, the free library of classical music')}</p>

      <form onSubmit={submit} className="im-bar">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {isLink
            ? <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>
            : <><circle cx="11" cy="11" r="7.5" /><path d="M21 21l-4.6-4.6" /></>}
        </svg>
        <input type="text" value={query} aria-label={t('Find free scores')}
          onChange={e => { setQuery(e.target.value); setSearchError(null); setImportError(null); setConfirmed(false); if (!e.target.value) setResults(null); }}
          placeholder={t('Name of a piece, or an IMSLP link')} />
        <button type="submit" disabled={!ready}>
          {busy ? <span className="im-spin" /> : isLink ? t('Import') : t('Search')}
        </button>
      </form>

      {!results && !searchError && !isLink && (
        <div className="im-chips">
          {EXAMPLES.map(x => <button key={x} type="button" disabled={busy} onClick={() => { setQuery(x); handleSearch(x); }}>{x}</button>)}
        </div>
      )}

      {isLink && (
        <div className="im-box">
          {isImslpLink ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 13, color: 'var(--t)' }}>
              <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}
                style={{ width: 18, height: 18, flexShrink: 0, accentColor: 'var(--accent)' }} />
              {t('I confirm I may use this score in my country.')}
            </label>
          ) : <p style={{ fontSize: 13, color: 'var(--t2)' }}>{t('Only IMSLP links work here.')}</p>}
          {importError && (
            <div style={{
              padding: '10px 14px', borderRadius: 8, background: 'var(--accent-bg)',
              fontSize: 13, color: 'var(--t2)',
            }}>
              {importError.code === 'imslp_html_page' ? (
                // IMSLP now shows a browser check before downloads, so a server can't fetch the
                // file. The reliable way: the person downloads it, then uploads it here.
                <>
                  <p style={{ margin: 0, lineHeight: 1.5, fontWeight: 600, color: 'var(--t)' }}>{t('IMSLP only allows this download in your own browser.')}</p>
                  <p style={{ margin: '4px 0 0', lineHeight: 1.5 }}>{t('It takes two steps: open the file on IMSLP and download it, then upload that PDF here.')}</p>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <a href={importError.fallbackUrl || value} target="_blank" rel="noopener noreferrer"
                      style={{ fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 8, background: 'var(--pop)', color: 'var(--pop-ink)', textDecoration: 'none' }}>
                      {t('1. Download from IMSLP')} ↗
                    </a>
                    {onUploadPdf && (
                      <button type="button" onClick={onUploadPdf}
                        style={{ fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 8, border: 'none', cursor: 'pointer', background: 'rgba(var(--accent-rgb),0.18)', color: 'var(--accent-fg)' }}>
                        {t('2. Upload the PDF')}
                      </button>
                    )}
                  </div>
                </>
              ) : <p style={{ margin: 0, lineHeight: 1.5 }}>{t(importError.message)}</p>}
              {importError.code !== 'imslp_html_page' && importError.fallbackUrl && (
                <a
                  href={importError.fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 8, fontSize: 11, fontWeight: 600, color: 'var(--accent-fg)', textDecoration: 'none' }}
                >
                  {t('Open file page on IMSLP to download manually')}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 10, height: 10 }}>
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
                  </svg>
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {searchError && <div className="im-box" style={{ fontSize: 13, color: 'var(--t2)' }}>{t(searchError)}</div>}

      {results !== null && results.length > 0 && (
        <div className="im-box" style={{ maxHeight: 380, overflowY: 'auto' }}>
            {results.map((r, i) => (
              <div key={i} className="im-row" style={{ ['--i' as string]: i,
                padding: '10px 12px', borderRadius: 10,
                background: 'var(--surface)',
                display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--t)', margin: 0, lineHeight: 1.3, wordBreak: 'break-word' }}>{r.title}</p>
                  {r.description && (
                    <p style={{ fontSize: 11, color: 'var(--t3)', margin: '3px 0 0', lineHeight: 1.4 }}>{r.description}</p>
                  )}
                </div>
                <a
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    flexShrink: 0, fontSize: 11, fontWeight: 600, padding: '7px 12px', borderRadius: 99,
                    color: 'var(--pop-ink)',
                    textDecoration: 'none', background: 'var(--pop)',
                    display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap',
                  }}
                >
                  {t('Open on IMSLP')}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" style={{ width: 10, height: 10 }}>
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
                  </svg>
                </a>
              </div>
            ))}
            <p style={{ fontSize: 11, color: 'var(--t3)', textAlign: 'center', marginTop: 4 }}>
              {t('Results from')} <a href="https://imslp.org" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>IMSLP</a>{t('. Copyright depends on your country — check the page before downloading.')}
            </p>
        </div>
      )}
    </section>
  );
}
