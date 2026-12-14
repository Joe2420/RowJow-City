import type { Config } from "../config.js";
import { PaperclipRuntime } from "./paperclip.js";
import { disabledRuntime, type AgentRuntime } from "./types.js";

export * from "./types.js";
export { PaperclipRuntime } from "./paperclip.js";

export function runtimeFromConfig(config: Config): AgentRuntime {
  if (!config.PAPERCLIP_URL) return disabledRuntime;
  if (!config.PAPERCLIP_BOARD_KEY || !config.PAPERCLIP_COMPANY_ID) {
    throw new Error("PAPERCLIP_URL is set, so PAPERCLIP_BOARD_KEY and PAPERCLIP_COMPANY_ID are required too.");
  }
  return new PaperclipRuntime({
    baseUrl: config.PAPERCLIP_URL.replace(/\/$/, ""),
    boardKey: config.PAPERCLIP_BOARD_KEY,
    companyId: config.PAPERCLIP_COMPANY_ID,
    sandboxCommand: config.PAPERCLIP_SANDBOX_COMMAND,
  });
}
