import { defineConfig } from "vite";

// Mermaid's layout modules load inside the dedicated diagram worker.
export default defineConfig({ worker: { format: "es" } });
