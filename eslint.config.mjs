import tseslint from "typescript-eslint";

export default [
  { ignores: ["out/**", "node_modules/**", ".vscode-test/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts"],
    rules: {
      curly: "error",
      eqeqeq: "error",
      "no-throw-literal": "error",
      semi: ["error", "always"],
    },
  },
];
