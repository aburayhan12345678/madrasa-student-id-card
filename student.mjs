import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";

const STORE = getStore("madrasa-student-public-records");
const MAX_BODY_BYTES = 2_500_000;
const ID_PATTERN = /^[a-f0-9]{32}$/i;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0"
  }
});

function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

async function readJson(request) {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    const error = new Error("Request body is too large");
    error.status = 413;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error("Invalid JSON body");
    error.status = 400;
    throw error;
  }
}

export default async (request) => {
  const url = new URL(request.url);

  // Public read endpoint: the unguessable QR ID is required to view a profile.
  if (request.method === "GET") {
    const publicId = url.searchParams.get("id") || "";
    if (!ID_PATTERN.test(publicId)) {
      return json({ error: "Invalid student ID" }, 400);
    }

    try {
      const record = await STORE.get(`student:${publicId}`, {
        type: "json",
        consistency: "strong"
      });
      if (!record) return json({ error: "Student not found" }, 404);

      return json({
        schoolName: record.schoolName || "",
        personType: record.personType || "student",
        name: record.name || "",
        father: record.father || "",
        photo: record.photo || "",
        idNumber: record.idNumber || "",
        roll: record.roll || "",
        department: record.department || "",
        year: record.year || "",
        teacherRole: record.teacherRole || "",
        teacherJoin: record.teacherJoin || "",
        birth: record.birth || "",
        phone: record.phone || "",
        address: record.address || ""
      });
    } catch (error) {
      console.error("Student read failed:", error);
      return json({ error: "Unable to read student data" }, 500);
    }
  }

  if (request.method !== "POST" && request.method !== "DELETE") {
    return json({ error: "Method not allowed" }, 405);
  }

  const expectedToken = process.env.STUDENT_ADMIN_TOKEN || "";
  const suppliedToken = (request.headers.get("authorization") || "")
    .replace(/^Bearer\s+/i, "");

  if (!expectedToken) {
    return json({ error: "STUDENT_ADMIN_TOKEN is not configured in Netlify" }, 503);
  }
  if (!sameSecret(suppliedToken, expectedToken)) {
    return json({ error: "Unauthorized" }, 401);
  }

  try {
    const body = await readJson(request);

    if (request.method === "DELETE") {
      if (body?.deleteAll === true) {
        const { blobs } = await STORE.list({ prefix: "student:" });
        for (const blob of blobs) {
          await STORE.delete(blob.key);
        }
        return json({ success: true, deleted: blobs.length });
      }

      const publicId = String(body?.publicId || "");
      if (!ID_PATTERN.test(publicId)) {
        return json({ error: "Invalid public ID" }, 400);
      }

      await STORE.delete(`student:${publicId}`);
      return json({ success: true, deleted: true });
    }

    const publicId = String(body?.publicId || "");
    if (!ID_PATTERN.test(publicId)) {
      return json({ error: "Invalid public ID" }, 400);
    }

    const photo = typeof body.photo === "string" ? body.photo : "";
    if (
      photo &&
      (!/^data:image\/(jpeg|png|webp);base64,/i.test(photo) || photo.length > 2_000_000)
    ) {
      return json({ error: "Invalid photo" }, 400);
    }

    const record = {
      schoolName: String(body.schoolName || "").slice(0, 160),
      personType: body.personType === "teacher" ? "teacher" : "student",
      name: String(body.name || "").slice(0, 160),
      father: String(body.father || "").slice(0, 160),
      photo,
      idNumber: String(body.idNumber || "").slice(0, 100),
      roll: String(body.roll || "").slice(0, 80),
      department: String(body.department || "").slice(0, 120),
      year: String(body.year || "").slice(0, 80),
      teacherRole: String(body.teacherRole || "").slice(0, 120),
      teacherJoin: String(body.teacherJoin || "").slice(0, 80),
      birth: String(body.birth || "").slice(0, 40),
      phone: String(body.phone || "").slice(0, 40),
      address: String(body.address || "").slice(0, 500)
    };

    if (!record.name || (record.personType === "student" && !record.roll)) {
      return json({ error: "Name and student roll are required" }, 400);
    }

    await STORE.setJSON(`student:${publicId}`, record);
    return json({ success: true });
  } catch (error) {
    if (error?.status) return json({ error: error.message }, error.status);
    console.error("Student API request failed:", error);
    return json({ error: "Unable to process student data" }, 500);
  }
};
