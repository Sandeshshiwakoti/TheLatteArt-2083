import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("/node_modules/")) return;
          const firebaseModule = id.match(/\/node_modules\/@firebase\/([^/]+)/);
          if (firebaseModule) return `firebase-${firebaseModule[1]}`;
          if (id.includes("/node_modules/firebase/")) return "firebase-sdk";
          if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/")) return "react-vendor";
          if (id.includes("/node_modules/lucide-react/")) return "icons";
          if (id.includes("/node_modules/qrcode.react/")) return "qr-code";
        },
      },
    },
  },
});
