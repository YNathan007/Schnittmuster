import { defineConfig } from "vite";

export default defineConfig({
  // Relative Pfade, damit die Seite auch unter https://<name>.github.io/Schnittmuster/ funktioniert
  base: "./",
  build: {
    // Drei Seiten: Editor (index.html), Generator aus Maßen (generator.html), Stoffverbrauch (stoff.html)
    rollupOptions: {
      input: { editor: "index.html", generator: "generator.html", stoff: "stoff.html" },
    },
  },
});
