// The last lessons opened on this device, for people who are not signed in: whoever leaves the
// page (to send the link in WeChat, say) finds the way back on the home page.

export interface DeviceRoom { id: string; name: string; at: number }

const KEY = 'unino_device_rooms';
const KEEP = 3;

export function deviceRooms(): DeviceRoom[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(r => typeof r?.id === 'string' && typeof r?.name === 'string' && typeof r?.at === 'number') : [];
  } catch { return []; }
}

function save(list: DeviceRoom[]) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP))); } catch {} }

export function rememberRoom(id: string, name: string) {
  save([{ id, name, at: Date.now() }, ...deviceRooms().filter(r => r.id !== id)]);
}

export function forgetDeviceRoom(id: string) { save(deviceRooms().filter(r => r.id !== id)); }
