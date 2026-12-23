import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({ plugins: [react()], base: "./", build: { target: "chrome100", assetsInlineLimit: 0 } });
