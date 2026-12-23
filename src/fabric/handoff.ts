/** Übergabe eines Musters vom Editor oder Generator an die Seite „Stoffverbrauch“ (stoff.html). */
const KEY = "schnittmuster-stoff";

export interface FabricJob {
  title: string;
  from: "editor" | "generator";
  /** Muster im Dateiformat des Editors (.schnitt.json) */
  pattern: string;
}

export function saveJob(job: FabricJob) {
  localStorage.setItem(KEY, JSON.stringify(job));
}

export function loadJob(): FabricJob | null {
  try {
    const job = JSON.parse(localStorage.getItem(KEY) ?? "");
    return job && typeof job.pattern === "string" ? job : null;
  } catch {
    return null;
  }
}
