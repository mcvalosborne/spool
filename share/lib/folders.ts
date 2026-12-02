import { z } from "zod";
import { query } from "./db";
import { folderField } from "./videos";

/**
 * Folders are a label on each video (`videos.folder`). The `folders` setting also keeps
 * names with no videos yet, so a folder made in the dashboard exists before anything is in it.
 */

const listSchema = z.array(z.string());

/** A folder name, cleaned the same way as `videos.folder`. Empty after cleaning is refused. */
export const folderName = folderField.refine((v): v is string => v !== null, "Give the folder a name.");

async function savedNames(): Promise<string[]> {
  const rows = await query<{ value: unknown }>(`select value from settings where key = 'folders'`);
  const raw = rows[0]?.value;
  const parsed = listSchema.safeParse(typeof raw === "string" ? JSON.parse(raw) : raw);
  return parsed.success ? parsed.data : [];
}

async function saveNames(names: string[]): Promise<void> {
  await query(
    `insert into settings (key, value) values ('folders', $1::text::jsonb)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify([...new Set(names)])],
  );
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/** Every folder: saved names plus any label a video carries (the Mac app sets those directly). */
export async function listFolders(): Promise<string[]> {
  const rows = await query<{ folder: string }>(`select distinct folder from videos where folder is not null`);
  return [...new Set([...(await savedNames()), ...rows.map((r) => r.folder)])].sort(byName);
}

export async function createFolder(name: string): Promise<void> {
  const names = await savedNames();
  if (!names.includes(name)) await saveNames([...names, name]);
}

/** Rename, moving every video along. Renaming onto an existing folder merges the two. */
export async function renameFolder(from: string, to: string): Promise<number> {
  const moved = await query<{ id: string }>(
    `update videos set folder = $2, updated_at = now() where folder = $1 returning id`,
    [from, to],
  );
  await saveNames([...(await savedNames()).filter((n) => n !== from), to]);
  return moved.length;
}

/** Remove the folder. Its videos stay in the library, outside any folder. */
export async function deleteFolder(name: string): Promise<number> {
  const moved = await query<{ id: string }>(
    `update videos set folder = null, updated_at = now() where folder = $1 returning id`,
    [name],
  );
  await saveNames((await savedNames()).filter((n) => n !== name));
  return moved.length;
}
