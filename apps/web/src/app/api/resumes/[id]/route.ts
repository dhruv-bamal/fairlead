import { resumeContent, resumeFileName } from "@fairlead/core";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import { resumeDocx } from "@/lib/resume-docx";
import { resumePdf } from "@/lib/resume-pdf";

const TYPES = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

/** Draws a saved version as PDF or Word, or returns an uploaded file as it was. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  const missing = new Response("That resume does not exist.", { status: 404 });
  if (!id.success) return missing;
  const { data: r } = await db.from("resumes").select("title, content, file_path, file_name").eq("id", id.data).maybeSingle();
  if (!r) return missing;

  let body: Uint8Array, name: string, type: keyof typeof TYPES;
  if (r.file_path) {
    const { data: file } = await db.storage.from("resumes").download(r.file_path);
    if (!file) return new Response("The file could not be read. Try again.", { status: 502 });
    type = r.file_path.endsWith(".pdf") ? "pdf" : "docx";
    [body, name] = [new Uint8Array(await file.arrayBuffer()), resumeFileName("", r.file_name.replace(/\.\w+$/, ""), type).replace(/_Resume(\.\w+)$/, "$1")];
  } else {
    const content = resumeContent.parse(r.content);
    type = new URL(request.url).searchParams.get("format") === "docx" ? "docx" : "pdf";
    const pdf = await resumePdf(content);
    // The Word file uses the size that fitted the PDF on one page.
    [body, name] = [new Uint8Array(type === "pdf" ? pdf.file : await resumeDocx(content, pdf.scale)), resumeFileName(content.name, r.title === "Full profile" ? "" : r.title, type)];
  }
  return new Response(body as BodyInit, {
    headers: { "content-type": TYPES[type], "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
}
