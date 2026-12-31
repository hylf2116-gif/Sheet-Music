// Accounts by phone number or email. The sign-in service only knows emails here, so a phone number
// becomes an address of ours that never gets mail. No text message is sent: the number is a login
// name, not a checked one.

interface AccountUser { email?: string; user_metadata?: { full_name?: unknown } }

const PHONE_AT = '@phone.uninomusic.com';

/** Country codes offered next to the number. Any other country: type + and its code. */
export type Dial = '86' | '1';
export const DIALS: { code: Dial; label: string }[] = [
  { code: '86', label: '🇨🇳 +86' },
  { code: '1', label: '🇺🇸 +1' },
];

/** The likely country, from the clock of this device. */
export function guessDial(): Dial {
  try { return /^(America|US)\//.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? '1' : '86'; } catch { return '86'; }
}

/** "138 0013 8000", "+86…", "0086…" → digits with the country code; null if it isn't a phone number.
 *  `dial` is the picked country; a code typed with + (or 00) wins over it. */
export function phoneDigits(input: string, dial: Dial = '86'): string | null {
  const s = input.normalize('NFKC').replace(/[\s\-().]/g, '').replace(/^00/, '+');
  const us = /^(?:\+1|1)?([2-9]\d{2}[2-9]\d{6})$/.exec(s);
  if (/^\+1/.test(s) || (dial === '1' && !/^\+|^86/.test(s))) return us && `1${us[1]}`;
  if (/^1[3-9]\d{9}$/.test(s)) return `86${s}`;            // mainland China, as people write it
  if (/^(\+?86)1[3-9]\d{9}$/.test(s)) return s.replace('+', '');
  if (/^\+86/.test(s)) return null;
  return /^\+[1-9]\d{7,14}$/.test(s) ? s.slice(1) : null;    // elsewhere: with the country code
}

/** What was typed → the address to sign in with; null if it is neither a phone number nor an email. */
export function loginEmail(input: string, dial?: Dial): string | null {
  const s = input.normalize('NFKC').trim();
  if (s.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
  const digits = phoneDigits(s, dial);
  return digits && digits + PHONE_AT;
}

/** The phone number or email, as its owner knows it. Only for the owner's own screen. */
export function accountLabel(user: AccountUser): string {
  const email = user.email ?? '';
  if (!email.endsWith(PHONE_AT)) return email;
  const d = email.slice(0, -PHONE_AT.length);
  return /^861\d{10}$/.test(d) ? d.slice(2).replace(/(\d{3})(\d{4})(\d{4})/, '$1 $2 $3') : `+${d}`;
}

/** A name others may see when none was given. Never the phone number. */
export function publicName(user: AccountUser | null | undefined): string {
  const email = user?.email ?? '';
  return email.endsWith(PHONE_AT) ? '' : email.split('@')[0];
}

let phoneOpen: Promise<boolean> | undefined;
/** Phone accounts need “Confirm email” off in Supabase, as nobody can open that mailbox. */
export function phoneSignupOpen(): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return Promise.resolve(false);
  return phoneOpen ??= fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
    .then(r => r.json()).then(s => s.mailer_autoconfirm === true)
    .catch(() => { phoneOpen = undefined; return false; });
}
