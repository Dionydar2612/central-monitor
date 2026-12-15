const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3000';
function getToken(): string | null {
  const stored = localStorage.getItem('auth');
  if (!stored) return null;
  try {
    return JSON.parse(stored).accessToken ?? null;
  } catch {
    return null;
  }
}
// token หมดอายุ (login ไว้เกิน 8 ชั่วโมง) หรือใช้ไม่ได้แล้ว -> ล้างแล้วกลับหน้า login แทนการโชว์ error ค้างไว้ในหน้า
function expireSession(res: Response, path: string) {
  if (res.status !== 401 || path.startsWith('/auth/') || !getToken()) return;
  localStorage.removeItem('auth');
  location.reload();
}

export async function apiFetch(path: string, options: RequestInit = {}) {
  const token = getToken();
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  expireSession(res, path);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(message || `Request failed (${res.status})`);
  }
  return res.json();
}

// ดาวน์โหลดไฟล์ (เช่น CSV) ด้วย token เดียวกัน แล้วให้ browser บันทึก
export async function apiDownload(path: string, filename: string) {
  const token = getToken();
  const res = await fetch(`${API_BASE_URL}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  expireSession(res, path);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message || `Request failed (${res.status})`);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Separate from apiFetch on purpose: multipart/form-data uploads must NOT
// have a manual Content-Type set, since the browser needs to generate its
// own boundary parameter for FormData bodies.
export async function apiUpload(path: string, formData: FormData) {
  const token = getToken();
  const headers: HeadersInit = {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(`${API_BASE_URL}${path}`, { method: 'POST', body: formData, headers });
  expireSession(res, path);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new Error(message || `Request failed (${res.status})`);
  }
  return res.json();
}

// อัปโหลดพร้อมแถบความคืบหน้า (fetch ไม่บอก progress ของการส่ง) - ไฟล์ใหญ่ เช่น import image
export function apiUploadWithProgress(path: string, formData: FormData, onProgress: (pct: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE_URL}${path}`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: any = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = {};
      }
      if (xhr.status === 401 && getToken()) {
        localStorage.removeItem('auth');
        location.reload();
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
      reject(new Error(xhr.status === 413 ? 'ไฟล์ใหญ่เกินที่ตั้งไว้ (IMAGE_IMPORT_MAX_MB)' : message || `Request failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('อัปโหลดไม่สำเร็จ (การเชื่อมต่อขาด)'));
    xhr.send(formData);
  });
}
