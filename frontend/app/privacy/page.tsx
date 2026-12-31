import type { Metadata } from 'next';
import LegalPage from '../LegalPage';

export const metadata: Metadata = { title: 'Privacy · UNINO' };

// DRAFT — written from what the app actually stores today. Have it checked before launch,
// and fill in the operator name and contact address.
export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="December 2026">
      <p>Unino lets a teacher and students open the same sheet music and mark it up together during a lesson.
        This page explains what we keep, why, and how to have it removed. 中文版本即将提供。</p>

      <h2>What we keep</h2>
      <ul>
        <li><b>Scores you upload or import</b> (PDF files, or photos, which your browser turns into a PDF before sending; the place and time stored in a photo
          are not sent) and the bar and note recognition made from them.</li>
        <li><b>Lesson rooms</b>: the marks drawn on the score, chat messages (the last 500 per room), the score name and
          the student name the teacher gives it.</li>
        <li><b>Names you type</b> when you join a room. You do not need to give your real name.</li>
        <li><b>Demo clips</b> a teacher records (video or audio) and attaches to a mark.</li>
        <li><b>Accounts</b> (optional): if you sign in, your email address or phone number (used only to log in; we send no text messages) and a list of your recent rooms, kept by our
          sign-in provider Supabase.</li>
        <li><b>Teacher and student connections</b> (optional): when a student accepts a teacher's invite, our server keeps that
          the two accounts are connected, the teacher's name, the name the teacher typed for the student, the homework
          (text, score, bars, date), and the student's answers and notes.</li>
        <li><b>On your device only</b>: the last few lessons you opened without signing in, settings such as theme, language, colour, zoom and the instrument you
          play, and a random ID that keeps your
          own marks yours. These stay in your browser. Your browser also
          keeps scores you opened for up to a week, so they open faster next time.</li>
        <li><b>Moving a lesson from WeChat to your browser</b>: our server holds your name and the key that makes you the
          host for up to 15 minutes, until your browser picks them up.</li>
      </ul>
      <p>We do not show ads, sell data, or use tracking or advertising cookies. Audio from the tuner and live pitch
        is analysed on your device and is not recorded or sent.</p>

      <h2>Who can see it</h2>
      <p>Anyone who has a room's link can open that room and see its score, marks and chat. Share links only with the
        people in your lesson. Only the room's teacher (host) can delete it.</p>
      <p>Homework, answers and notes are shown only to that teacher and that student. Whoever opens an unused invite link
        sees the teacher's name and can accept it, so send it only to the student it is meant for.</p>

      <h2>Services we use</h2>
      <ul>
        <li><b>Vercel</b> (website) and <b>Railway</b> (server and storage) host the app.</li>
        <li><b>Supabase</b> handles sign-in, if you choose to sign in.</li>
        <li><b>Anthropic</b> (Claude): when a teacher presses “AI marks”, the recognized notes of that score (not the PDF,
          names or chat) are sent to suggest practice marks.</li>
        <li><b>IMSLP</b>: when you search or import public-domain music, your search words are sent to IMSLP.</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>Rooms stay until the teacher deletes them (My Scores → Delete), which removes the marks, chat and, when no other
        room uses it, the PDF. Server backups are kept for up to one week. You can ask us to delete anything sooner.</p>
      <p>Homework stays until the teacher deletes it, or until the teacher or the student ends the connection. Ending it
        deletes the homework, answers and notes between them for both.</p>

      <h2>Children</h2>
      <p>Many students are young. A student under 13 (or the age set by local law) should use Unino with a parent or
        teacher who has agreed to this policy. Students do not need an account or an email address
        to join a lesson. Homework needs an account; for a student under that age, a parent should create it and accept
        the teacher's invite.</p>

      <h2>Your choices</h2>
      <p>You can ask to see, correct or delete data about you by writing to <b>hfunino2026@gmail.com</b>. We answer within 30 days.</p>

      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes and important changes are shown in the app.</p>
    </LegalPage>
  );
}
