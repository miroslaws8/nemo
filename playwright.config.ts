// The engine's Playwright config lives in engine/ (the package runs it from dist/engine). This
// file keeps a bare `playwright test` in this repository working: the QA console and the scripts
// that run Playwright without --config.
export { default } from "./engine/playwright.config";
