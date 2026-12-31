// Students and homework: the lasting connection between a teacher and a student (server: studio.js).
import { backendUrl } from './config';
import { hostAuth, supabaseToken } from './library';

export type HomeworkStatus = 'practised' | 'can' | 'help';

export interface Homework {
  id: string;
  text: string;
  bars: string;
  due: string | null;        // YYYY-MM-DD
  createdAt: string;
  roomId: string | null;     // the score to practise, if it still exists
  scoreName: string;
  status: HomeworkStatus | null;
  note: string;              // the student's words
  statusAt: string | null;
}
export interface Student { id: string; name: string; joined: boolean; code: string | null; news: number; homework: Homework[] }
export interface Teacher { id: string; name: string; homework: Homework[] }
export interface Studio { students: Student[]; teachers: Teacher[] }

export const EMPTY_STUDIO: Studio = { students: [], teachers: [] };

async function post<T>(path: string, body: object = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(backendUrl(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, supabaseToken: await supabaseToken() }),
    });
  } catch { throw new Error('No connection. Try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not save.');
  return data;
}

// Each call answers with the whole new picture.
export const fetchStudio = () => post<Studio>('/studio');
export const addStudent = (name: string, teacherName: string) => post<Studio>('/studio/student', { name, teacherName });
export const readInvite = (code: string) => post<{ teacherName: string; studentName: string }>('/studio/invite', { code });
export const acceptInvite = (code: string) => post<Studio>('/studio/accept', { code });
export const endConnection = (linkId: string) => post<Studio>(`/studio/link/${linkId}/remove`);
export const markSeen = (linkId: string) => post<Studio>(`/studio/link/${linkId}/seen`);
export const answerHomework = (id: string, status: HomeworkStatus | null, note: string) => post<Studio>(`/studio/homework/${id}/status`, { status, note });
export const deleteHomework = (id: string) => post<Studio>(`/studio/homework/${id}/delete`);
export async function giveHomework(linkId: string, hw: { text: string; bars: string; due: string; roomId: string }) {
  const hostToken = hw.roomId ? (await hostAuth(hw.roomId)).hostToken : null;
  return post<Studio>(`/studio/link/${linkId}/homework`, { ...hw, hostToken });
}

export const inviteLink = (code: string) => `${window.location.origin}/?invite=${code}`;
