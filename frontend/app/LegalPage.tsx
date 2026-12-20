// Shared layout for the Privacy and Terms pages (plain, readable, works in light and dark).
import Link from 'next/link';

export default function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="min-h-screen px-4 py-12" style={{ color: 'var(--t, #1c1c1e)' }}>
      <article className="mx-auto max-w-2xl leading-relaxed text-[15px] [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-8 [&_h2]:mb-2 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_li]:my-1.5">
        <Link href="/" className="text-sm opacity-70 hover:opacity-100">← Unino</Link>
        <h1 className="text-3xl font-semibold mt-6">{title}</h1>
        <p className="text-sm opacity-60">Last updated: {updated}</p>
        {children}
      </article>
    </main>
  );
}
