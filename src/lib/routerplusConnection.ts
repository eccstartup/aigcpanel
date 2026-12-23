/**
 * Shared routerplus glue (renderer + main process).
 *
 * The bundled catalog/data and the resolution logic live in
 * `src/vendor/routerplus` (MIT, see VENDORED.md). Keep this file free of
 * renderer-only or Node-only imports so both processes can use it.
 */
import { providers } from "../vendor/routerplus/catalog.js";
import { resolveConnection } from "../vendor/routerplus/connection.js";
import type { ChatResponse } from "../vendor/routerplus/call-types.js";
import type {
    Connection,
    Provider as RPProvider,
} from "../vendor/routerplus/types.js";

export type RouterPlusUrlParamView = {
    id: string;
    label: string;
    placeholder: string;
    pattern: string;
};

export type RouterPlusEndpointView = {
    id: string;
    label: string;
    description: string;
    apiStyle: string;
    protocol: string;
    exampleModels: string[];
};

export type RouterPlusProviderView = {
    id: string;
    title: string;
    description: string;
    homepage: string | null;
    docsUrl: string | null;
    apiKeyUrl: string | null;
    urlParams: RouterPlusUrlParamView[];
    endpoints: RouterPlusEndpointView[];
};

/**
 * Chat providers that the bundled catalog can resolve over plain HTTP.
 * System One / websocket endpoints are intentionally left out: the chat
 * call layer (callModel/streamModel) does not handle them.
 */
export const ROUTERPLUS_CHAT_API_STYLES = [
    "anthropic_messages",
    "openai_responses",
    "openai_chat_completions",
    "gemini_generate_content",
    "gemini_interactions",
    "kiro_codewhisperer",
];
const CHAT_STYLES_SUPPORTED = new Set(ROUTERPLUS_CHAT_API_STYLES);

export const ROUTERPLUS_AIGC_FAMILY_STYLES: Record<string, string[]> = {
    text_to_speech: ["openai_audio_speech", "openai_speech"],
    speech_to_text: ["openai_audio_transcriptions", "openai_transcriptions"],
    image_generation: ["openai_images", "openai_images_generations"],
    image_edit: ["openai_images_edits", "openai_images_edit", "openai_images"],
};

export const ROUTERPLUS_AIGC_FAMILY_FUNCTION: Record<string, string> = {
    text_to_speech: "soundTts",
    speech_to_text: "asr",
    image_generation: "textToImage",
    image_edit: "imageToImage",
};

/** The aigcpanel capability a routerplus endpoint family/api-style maps to. */
export const routerPlusAigcFunction = (
    family: string,
    apiStyle: string,
): string | null => {
    const styles = ROUTERPLUS_AIGC_FAMILY_STYLES[family];
    if (!styles || !styles.includes(String(apiStyle || ""))) {
        return null;
    }
    return ROUTERPLUS_AIGC_FAMILY_FUNCTION[family] || null;
};

export const listRouterPlusChatProviders = (
    language: "zh" | "en" = "zh",
): RouterPlusProviderView[] => {
    const result: RouterPlusProviderView[] = [];
    const pick = (text: { zh: string; en: string }): string =>
        (language === "en" ? text.en : text.zh) || text.en || text.zh || "";
    for (const p of providers as readonly RPProvider[]) {
        const endpoints: RouterPlusEndpointView[] = p.endpoints
            .filter(
                (e) =>
                    e.family === "chat" &&
                    e.transport === "http" &&
                    e.protocol !== "systemone" &&
                    (!e.apiStyle || CHAT_STYLES_SUPPORTED.has(e.apiStyle)),
            )
            .map((e) => ({
                id: e.id,
                label: pick(e.label) || e.id,
                description: e.description ? pick(e.description) : "",
                apiStyle: e.apiStyle || e.protocol,
                protocol: e.protocol,
                exampleModels: [...(e.exampleModels || [])],
            }));
        if (!endpoints.length) {
            continue;
        }
        result.push({
            id: p.id,
            title: pick(p.displayName) || p.id,
            description: p.description ? pick(p.description) : "",
            homepage: p.homepage,
            docsUrl: p.docsUrl,
            apiKeyUrl: p.apiKeyUrl,
            urlParams: (p.urlParams || []).map((x) => ({
                id: x.id,
                label: pick(x.label) || x.id,
                placeholder: x.placeholder ? pick(x.placeholder) : "",
                pattern: x.pattern || "",
            })),
            endpoints,
        });
    }
    return result;
};

export type RouterPlusConnectionInput = {
    providerId: string;
    endpointId: string;
    apiKey: string;
    modelId: string;
    params?: Record<string, string>;
};

export const resolveRouterPlusConnection = (
    input: RouterPlusConnectionInput,
): Connection => {
    return resolveConnection({
        provider: input.providerId,
        endpoint: input.endpointId,
        apiKey: input.apiKey,
        model: input.modelId,
        params: input.params || {},
    });
};

/** Extract visible text from a normalized routerplus chat response. */
export const routerPlusResponseText = (response: ChatResponse): string => {
    return (response.content || [])
        .filter(
            (block): block is { type: "text"; text: string } =>
                block.type === "text",
        )
        .map((block) => block.text)
        .join("");
};

/** Get the display title for a routerplus provider id (unknown ids pass through). */
export const routerPlusProviderTitle = (providerId: string): string => {
    const p = providers.find((x) => x.id === providerId);
    return p ? p.displayName.zh || p.displayName.en || p.id : providerId;
};
