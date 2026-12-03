type UploadReply = { uploadId?: string; uploadUrl?: string; imageKey?: string; error?: string };

async function uploadRequest(body: Record<string, unknown>, signal?: AbortSignal): Promise<UploadReply> {
  const response = await fetch('/api/upload', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const reply = await response.json() as UploadReply;
  if (!response.ok) throw new Error(reply.error || '照片没传上来，请重试。');
  return reply;
}

/** Only saving a diary entry starts an upload; the selected file goes straight to private storage. */
export async function uploadPhoto(file: File, signal?: AbortSignal): Promise<string> {
  const prepared = await uploadRequest({ action: 'prepare', contentType: file.type, size: file.size }, signal);
  if (!prepared.uploadId || !prepared.uploadUrl) throw new Error('照片没传上来，请重试。');
  const uploaded = await fetch(prepared.uploadUrl, {
    method: 'PUT', headers: { 'Content-Type': file.type }, body: file, signal,
  });
  if (!uploaded.ok) throw new Error('照片没传上来，请重试。');
  const completed = await uploadRequest({ action: 'complete', uploadId: prepared.uploadId }, signal);
  if (!completed.imageKey) throw new Error('照片没传上来，请重试。');
  return completed.imageKey;
}
