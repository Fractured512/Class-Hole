import react from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";

// https://vite.dev/config/
const builtAt = new Date().toISOString().slice(0, 16).replace("T", " ");
const version = process.env.npm_package_version ?? "0.1.3";
const buildStamp = `v${version} · ${builtAt} UTC`;

export default defineConfig({
  base: "./",
  define: { __APP_BUILD__: JSON.stringify(buildStamp) },
  server: {
    allowedHosts: process.env.FREECODE_PREVIEW_HOST ? [process.env.FREECODE_PREVIEW_HOST] : [],
  },
  fmt: {},
  lint: {
    plugins: ["react", "typescript", "oxc"],
    rules: {
      "react/rules-of-hooks": "error",
      "react/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
        },
      ],
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  plugins: lazyPlugins(() => [react()]),
});
