import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // These files are intentionally executed as CommonJS by Node.
    files: ["server.js", "lib/bridge-relay-auth.js", "tests/**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // ストアアプリの試作（mobile/）は別の package。生成物・依存は対象外
    "mobile/node_modules/**",
    "mobile/dist/**",
    "mobile/ios/**",
    "mobile/android/**",
  ]),
]);

export default eslintConfig;
