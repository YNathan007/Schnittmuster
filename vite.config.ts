import { defineConfig } from "vite";

export default defineConfig({
  // Relative Pfade, damit die Seite auch unter https://<name>.github.io/Schnittmuster/ funktioniert
  base: "./",
  build: {
    // Zwei Seiten: der Editor (index.html) und der Generator aus Maßen (generator.html)
    rollupOptions: {
      input: { editor: "index.html", generator: "generator.html" },
    },
  },
});
