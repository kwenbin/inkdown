import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "es2022",
    minify: "esbuild",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom/client"],
          "codemirror-core": ["@codemirror/view", "@codemirror/state"],
          "codemirror-language": ["@uiw/react-codemirror", "@codemirror/lang-markdown", "@codemirror/language", "@codemirror/search"],
          "markdown-preview": ["react-markdown", "remark-gfm", "remark-breaks", "rehype-highlight"],
          "markdown-html": ["rehype-raw", "rehype-sanitize"],
          "pdf-capture": ["html2canvas"],
          "pdf-writer": ["jspdf"],
        },
      },
    },
  },
});
