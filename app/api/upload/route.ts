import { assertSameOrigin, fail, HttpError, json, readJson, requireUser } from "@/lib/server/http";
import { completePhoto, preparePhoto } from '@/lib/server/photo-storage';

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await readJson(request);
    if (body.action === 'prepare') return json(await preparePhoto(user.id, body, request.signal), 201);
    if (body.action === 'complete') return json(await completePhoto(user.id, body.uploadId, request.signal), 201);
    throw new HttpError(400, '没有找到这项操作。');
  } catch (error) { return fail(error); }
}
