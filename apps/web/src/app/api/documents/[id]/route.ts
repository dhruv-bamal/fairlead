import { DOCUMENT_TYPES, type DocumentType } from "@fairlead/core";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";

/** Always a download, never opened inside the site, because the file came from someone else. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = await requireOwner();
  const id = z.uuid().safeParse((await params).id);
  const missing = new Response("That document does not exist.", { status: 404 });
  if (!id.success) return missing;
  const { data: d } = await db.from("documents").select("title, file_path").eq("id", id.data).maybeSingle();
  if (!d) return missing;
  const { data: file } = await db.storage.from("documents").download(d.file_path);
  if (!file) return new Response("The file could not be read. Try again.", { status: 502 });
  const type = d.file_path.split(".")[1] as DocumentType;
  const name = d.title.normalize("NFKD").replace(/[^A-Za-z0-9 ]+/g, " ").trim().replace(/ +/g, "_").slice(0, 100) || "document";
  return new Response(file, { headers: { "content-type": DOCUMENT_TYPES[type], "content-disposition": `attachment; filename="${name}.${type}"`, "cache-control": "no-store" } });
}
