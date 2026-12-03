import { del, get, issueSignedToken, presignUrl, put } from '@vercel/blob';
import { Buffer } from 'node:buffer';
import { database, HttpError, imageUrl } from './http';
import { inspectImage } from './images';
import { rateLimit } from './store';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
type PhotoMime = keyof typeof extensions;
type Ticket = {
  id: string; user_id: string; staging_key: string; image_key: string; mime: PhotoMime;
  expected_bytes: number; status: 'pending' | 'processing' | 'complete' | 'failed'; expires_at: string;
  lease_id: string | null; lease_expires_at: string | null;
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const unavailable = () => new HttpError(503, '照片没传上来，请重试。');

async function removeQuietly(pathname: string) {
  try { await del(pathname); } catch { console.warn('Photo cleanup deferred.'); }
}

/** The signing material remains server-side. The browser receives one constrained PUT URL. */
export async function preparePhoto(userId: string, body: Record<string, unknown>, signal: AbortSignal) {
  if (typeof body.contentType !== 'string' || !Object.hasOwn(extensions, body.contentType))
    throw new HttpError(415, '请选择有效的 JPEG、PNG 或 WebP 照片。');
  if (!Number.isSafeInteger(body.size) || Number(body.size) < 1 || Number(body.size) > MAX_PHOTO_BYTES)
    throw new HttpError(413, '照片大小需要在 5 MB 以内。');
  await rateLimit('kitchen_uploads', userId, 40);
  const mime = body.contentType as PhotoMime;
  const id = crypto.randomUUID(), staging = `staging/${id}.${extensions[mime]}`;
  const imageKey = `images/${crypto.randomUUID()}.${extensions[mime]}`;
  const validUntil = Date.now() + 5 * 60_000;
  await database().prepare('INSERT INTO kitchen_upload_tickets (id,user_id,staging_key,image_key,mime,expected_bytes,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(id, userId, staging, imageKey, mime, body.size, new Date().toISOString(), new Date(validUntil).toISOString()).run();
  try {
    const signed = await issueSignedToken({ pathname: staging, operations: ['put'], validUntil,
      allowedContentTypes: [mime], maximumSizeInBytes: MAX_PHOTO_BYTES, abortSignal: signal });
    const { presignedUrl } = await presignUrl(signed, { operation: 'put', pathname: staging, access: 'private',
      validUntil, allowedContentTypes: [mime], maximumSizeInBytes: MAX_PHOTO_BYTES,
      addRandomSuffix: false, allowOverwrite: false, ttlDays: 1 });
    return { uploadId: id, uploadUrl: presignedUrl };
  } catch {
    await database().prepare("UPDATE kitchen_upload_tickets SET status='failed' WHERE id=? AND user_id=?").bind(id, userId).run();
    throw unavailable();
  }
}

async function photoBytes(stream: ReadableStream<Uint8Array>, expected: number, signal: AbortSignal) {
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > MAX_PHOTO_BYTES) { await reader.cancel(); throw new HttpError(413, '照片大小需要在 5 MB 以内。'); }
      chunks.push(next.value);
    }
    signal.throwIfAborted();
    if (length !== expected) throw new HttpError(400, '照片文件不完整，请重新选择。');
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally { signal.removeEventListener('abort', cancel); reader.releaseLock(); }
}

function result(ticket: Ticket) { return { imageKey: ticket.image_key, imageUrl: imageUrl(ticket.image_key) }; }

export async function completePhoto(userId: string, uploadId: unknown, signal: AbortSignal) {
  if (typeof uploadId !== 'string' || !uuid.test(uploadId)) throw new HttpError(400, '照片编号不正确，请重新上传。');
  const db = database();
  const ticket = await db.prepare('SELECT * FROM kitchen_upload_tickets WHERE id=? AND user_id=?').bind(uploadId, userId).first<Ticket>();
  if (!ticket) throw new HttpError(404, '照片不存在。');
  if (ticket.status === 'complete') return result(ticket);
  if (ticket.status === 'failed') {
    await removeQuietly(ticket.staging_key);
    throw new HttpError(410, '照片上传已过期，请重新上传。');
  }
  if (ticket.expires_at <= new Date().toISOString()) {
    const expired = await db.prepare("UPDATE kitchen_upload_tickets SET status='failed' WHERE id=? AND user_id=? AND julianday(expires_at)<=julianday('now') AND (status='pending' OR (status='processing' AND julianday(lease_expires_at)<=julianday('now')))")
      .bind(ticket.id, userId).run();
    if (!expired.meta.changes) throw new HttpError(409, '照片正在保存，请稍后重试。');
    await removeQuietly(ticket.staging_key);
    throw new HttpError(410, '照片上传已过期，请重新上传。');
  }
  await rateLimit('kitchen_uploads', userId, 40);
  const leaseId = crypto.randomUUID(), imageKey = `images/${crypto.randomUUID()}.${extensions[ticket.mime]}`;
  const claimed = await db.prepare("UPDATE kitchen_upload_tickets SET status='processing',lease_id=?,lease_expires_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','+90 seconds'),image_key=? WHERE id=? AND user_id=? AND julianday(expires_at)>julianday('now') AND (status='pending' OR (status='processing' AND julianday(lease_expires_at)<=julianday('now')))")
    .bind(leaseId, imageKey, ticket.id, userId).run();
  if (!claimed.meta.changes) throw new HttpError(409, '照片正在保存，请稍后重试。');
  const operationSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  let attemptedPublish = false;
  try {
    const object = await get(ticket.staging_key, { access: 'private', useCache: false, abortSignal: operationSignal });
    if (!object || object.statusCode !== 200) throw new HttpError(404, '照片还没有传完，请重试。');
    if (object.blob.size < 1 || object.blob.size > MAX_PHOTO_BYTES || object.blob.size !== ticket.expected_bytes) {
      await object.stream.cancel();
      throw new HttpError(413, '照片大小需要在 5 MB 以内。');
    }
    const bytes = await photoBytes(object.stream, ticket.expected_bytes, operationSignal);
    const info = inspectImage(bytes);
    if (info.mime !== ticket.mime) throw new HttpError(415, '请选择有效的 JPEG、PNG 或 WebP 照片。');
    // Only this authenticated server can write the final path. A staging PUT can never change it.
    attemptedPublish = true;
    await put(imageKey, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { access: 'private', contentType: info.mime,
      addRandomSuffix: false, allowOverwrite: false, abortSignal: operationSignal });
    operationSignal.throwIfAborted();
    const committed = await db.batch([
      db.prepare("INSERT INTO kitchen_uploads (key,user_id,mime,bytes,width,height,created_at) SELECT ?,?,?,?,?,?,? FROM kitchen_upload_tickets WHERE id=? AND user_id=? AND lease_id=? AND status='processing' AND julianday(lease_expires_at)>julianday('now')")
        .bind(imageKey, userId, info.mime, bytes.length, info.width, info.height, new Date().toISOString(), ticket.id, userId, leaseId),
      db.prepare("UPDATE kitchen_upload_tickets SET status='complete',lease_expires_at=NULL WHERE id=? AND user_id=? AND lease_id=? AND status='processing' AND EXISTS (SELECT 1 FROM kitchen_uploads WHERE key=kitchen_upload_tickets.image_key AND user_id=kitchen_upload_tickets.user_id)").bind(ticket.id, userId, leaseId),
    ]);
    if (!committed[0].meta.changes || !committed[1].meta.changes) throw new HttpError(409, '照片正在保存，请稍后重试。');
    await removeQuietly(ticket.staging_key);
    return { imageKey, imageUrl: imageUrl(imageKey) };
  } catch (error) {
    // A failed network response does not prove the database transaction failed.
    // Check before cleanup so an already committed diary photo is never deleted.
    let settled: Ticket | null;
    try { settled = await db.prepare('SELECT * FROM kitchen_upload_tickets WHERE id=? AND user_id=?').bind(ticket.id, userId).first<Ticket>(); }
    catch { throw unavailable(); }
    if (settled?.status === 'complete') {
      if (attemptedPublish && settled.image_key !== imageKey) await removeQuietly(imageKey);
      await removeQuietly(ticket.staging_key);
      return result(settled);
    }
    if (attemptedPublish) await removeQuietly(imageKey);
    const invalid = error instanceof HttpError && [400, 413, 415].includes(error.status);
    const released = await db.prepare("UPDATE kitchen_upload_tickets SET status=?,lease_id=NULL,lease_expires_at=NULL WHERE id=? AND user_id=? AND lease_id=? AND status='processing'")
      .bind(invalid ? 'failed' : 'pending', ticket.id, userId, leaseId).run();
    if (invalid && released.meta.changes) await removeQuietly(ticket.staging_key);
    throw error instanceof HttpError ? error : unavailable();
  }
}
