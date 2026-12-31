import type { Metadata } from 'next';
import LegalPage from '../LegalPage';

export const metadata: Metadata = { title: 'Terms · UNINO' };

// DRAFT — have it checked before launch, and fill in the operator name, place and contact address.
export default function Terms() {
  return (
    <LegalPage title="Terms of Use" updated="December 2026">
      <p>By using Unino you agree to these terms. 中文版本即将提供。</p>

      <h2>Your music</h2>
      <p>Only upload scores you have the right to use: music in the public domain, or music you own or have permission
        to share. You keep all rights to what you upload and draw. You let us store and show it to the people in your
        room so the lesson works. We remove material when a rights holder shows it was shared without permission.</p>

      <h2>Use it kindly</h2>
      <ul>
        <li>No harassment, hateful content, or anything unsafe for students.</li>
        <li>Do not try to get into rooms that are not shared with you, or to disrupt or overload the service.</li>
        <li>Teachers are responsible for who they invite into their rooms and who they connect with as students. For a young
          student, agree on it with a parent first.</li>
        <li>Use homework and notes for music lessons only.</li>
      </ul>

      <h2>Recognition and AI</h2>
      <p>Bar detection, note recognition, playback and AI practice marks are helpers and can be wrong. Always check
        them against the printed score.</p>

      <h2>The service</h2>
      <p>Unino is provided “as is”. We work to keep it running and your data safe, but we cannot promise it will
        never be unavailable or lose data, so keep your own copy of important scores (Export PDF).</p>

      <h2 id="contact">Contact</h2>
      <p><b>Harry F</b>, <b>hfunino2026@gmail.com</b>.</p>
    </LegalPage>
  );
}
