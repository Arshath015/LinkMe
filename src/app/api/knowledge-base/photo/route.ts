import { NextRequest, NextResponse } from "next/server";
import { getProfilePhoto, savePersonalPhoto } from "@/lib/knowledge-base";
import { getAuthenticatedAccount } from "@/lib/session";

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isValidImage(data: Buffer, mimeType: string): mimeType is "image/jpeg" | "image/png" {
  if (mimeType === "image/jpeg") {
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  }
  return mimeType === "image/png" && data.length >= PNG_SIGNATURE.length &&
    data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const photo = await getProfilePhoto(account.dataScope);
    if (!photo) return NextResponse.json({ error: "No profile photo is saved." }, { status: 404 });
    return new NextResponse(new Uint8Array(photo.data), {
      headers: {
        "Content-Type": photo.mimeType,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the profile photo.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Photo upload could not be read." }, { status: 400 });
  }
  const upload = form.get("photo");
  if (!(upload instanceof File) || upload.size === 0) {
    return NextResponse.json({ error: "Select a JPG or PNG profile photo." }, { status: 400 });
  }
  if (upload.size > MAX_PHOTO_BYTES) {
    return NextResponse.json({ error: "Profile photos must be 3 MB or smaller." }, { status: 413 });
  }
  if (upload.type !== "image/jpeg" && upload.type !== "image/png") {
    return NextResponse.json({ error: "Only JPG and PNG profile photos are supported." }, { status: 415 });
  }
  const data = Buffer.from(await upload.arrayBuffer());
  if (!isValidImage(data, upload.type)) {
    return NextResponse.json({ error: "The selected file is not a valid JPG or PNG image." }, { status: 415 });
  }

  try {
    await savePersonalPhoto(account.dataScope, data, upload.type);
    return NextResponse.json({ ok: true, mimeType: upload.type });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the profile photo.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
