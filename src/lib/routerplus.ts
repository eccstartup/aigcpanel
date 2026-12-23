import {
    resolveRouterPlusConnection,
    type RouterPlusConnectionInput,
} from "./routerplusConnection";
export * from "./routerplusConnection";

// Keep this import after routerplusConnection: the upstream package has a
// catalog -> config -> connection -> catalog cycle and expects catalog to be
// evaluated first. Importing call.js before catalog leaves COMPATIBILITIES in
// the temporal dead zone.
import { callModel } from "../vendor/routerplus/call.js";
import type { ChatRequest } from "../vendor/routerplus/call-types.js";

/**
 * Text-model chat through routerplus (`callModel`). This is used by the
 * prompt-generation model store, not by the OpenCode agent host.
 */
export const routerPlusChat = async (option: {
    connection: RouterPlusConnectionInput;
    prompt: string;
    systemPrompt?: string | null;
    extra?: Record<string, any> | null;
}): Promise<string> => {
    const conn = resolveRouterPlusConnection(option.connection);
    const extra = option.extra || {};
    const request: ChatRequest = {
        ...(extra as any),
        system: option.systemPrompt || undefined,
        messages: [{ role: "user", content: option.prompt }],
    };
    const response = await callModel(conn, request);
    return (response.content || [])
        .filter(
            (block): block is { type: "text"; text: string } =>
                block.type === "text",
        )
        .map((block) => block.text)
        .join("");
};
