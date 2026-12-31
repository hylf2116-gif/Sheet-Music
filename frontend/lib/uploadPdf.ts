// Sends a PDF to the server. XMLHttpRequest rather than fetch, because only it reports progress:
// on a slow connection the person must see that something is happening.

const STALL_MS = 60_000; // nothing sent or received for this long = give up

export function uploadPdf(url: string, file: File, onProgress: (percent: number) => void): Promise<{ url: string; scoreName?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => xhr.abort(), STALL_MS);
    };
    const offline = () => { clearTimeout(timer); reject(new Error('The upload stopped. Check your internet and try again.')); };
    xhr.upload.onprogress = e => { alive(); if (e.lengthComputable) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100))); };
    xhr.onerror = offline;
    xhr.onabort = offline;
    xhr.onload = () => {
      clearTimeout(timer);
      let body: { url?: string; scoreName?: string; error?: string } = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && body.url) resolve({ url: body.url, scoreName: body.scoreName });
      else reject(new Error(body.error || 'Upload failed. Try again.'));
    };
    xhr.open('POST', url);
    const form = new FormData();
    form.append('pdf', file);
    alive();
    xhr.send(form);
  });
}

/** Reads the start of the file: phones do not always give a PDF its type or its name. */
export async function looksLikePdf(file: File): Promise<boolean> {
  try { return (await file.slice(0, 1024).text()).includes('%PDF-'); } catch { return false; }
}
