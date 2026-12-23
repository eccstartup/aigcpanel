/**
 * RouterPlus local Connection Catalog integration (main process + agent worker).
 *
 * The single source of truth is the user's routerplus config.json
 * (`~/.config/routerplus/config.json` by default, override with
 * AIGCPANEL_ROUTERPLUS_CONFIG). It supplies connection ids, provider/endpoint,
 * URL params, extra headers and API keys. Nothing here persists or returns the
 * key to the renderer.
 *
 * NOTE: keep `catalog` as the first routerplus import. Upstream has a
 * catalog -> config -> connection -> catalog cycle and expects catalog to be
 * evaluated first (otherwise COMPATIBILITIES is in the temporal dead zone).
 */
import { getProvider } from "../../src/vendor/routerplus/catalog.js";
import os from "node:os";
import path from "node:path";
import { readConnectionCatalogFile } from "../../src/vendor/routerplus/config-file.js";
import {
    listModelsFromCatalog,
    resolveConnectionFromCatalog,
} from "../../src/vendor/routerplus/config.js";
import { apiStyleFor } from "../../src/vendor/routerplus/connection.js";
import { callModel } from "../../src/vendor/routerplus/call.js";
import type { ChatRequest } from "../../src/vendor/routerplus/call-types.js";
import type { Connection } from "../../src/vendor/routerplus/types.js";
import {
    routerPlusAigcFunction,
    routerPlusResponseText,
    ROUTERPLUS_CHAT_API_STYLES,
} from "../../src/lib/routerplusConnection.js";

export type RouterplusConnectionView = {
    id: string;
    label: string;
    providerId: string;
    endpointId: string;
    family: string;
    transport: string;
    protocol: string;
    apiStyle: string;
    chatSupported: boolean;
    aigcFunction: string | null;
    model: string;
    exampleModels: string[];
    hasApiKey: boolean;
    url: string;
    /** Raw string params from the connection entry (no secrets). */
    params: Record<string, string>;
    /** e.g. `aliyunBailian` when this entry delegates to an in-app adapter. */
    adapter: string | null;
    error?: string;
};

export const routerplusConfigPath = (): string => {
    const override = String(
        process.env.AIGCPANEL_ROUTERPLUS_CONFIG || "",
    ).trim();
    if (override) return path.resolve(override);
    return path.join(os.homedir(), ".config", "routerplus", "config.json");
};

export const readRouterplusEntries = (): readonly any[] => {
    return readConnectionCatalogFile(routerplusConfigPath()) as readonly any[];
};

const endpointForEntry = (entry: any) => {
    const provider =
        typeof entry.provider === "string"
            ? getProvider(entry.provider)
            : entry.provider;
    if (!provider) {
        return { provider: null, endpoint: null, providerId: "" };
    }
    const endpointId =
        entry.endpoint ||
        provider.defaultEndpoint ||
        provider.endpoints?.[0]?.id ||
        "";
    const endpoint =
        (provider.endpoints || []).find((one: any) => one.id === endpointId) ||
        null;
    return { provider, endpoint, providerId: provider.id || "" };
};

/**
 * Convert the file's connections into route-able UI metadata. API keys never
 * leave the main process; only `hasApiKey` is exposed.
 */
export const routerplusConnectionViews = (): RouterplusConnectionView[] => {
    const entries = readRouterplusEntries();
    const views: RouterplusConnectionView[] = [];
    for (const entry of entries) {
        const { provider, endpoint, providerId } = endpointForEntry(entry);
        const auth = endpoint?.auth ?? provider?.auth;
        let apiStyle = "";
        if (endpoint) {
            try {
                apiStyle = String(
                    apiStyleFor(
                        auth?.type || "api_key",
                        endpoint.protocol || "messages",
                        endpoint.apiStyle ?? null,
                    ),
                );
            } catch (e) {
                apiStyle = "";
            }
        }
        const family = endpoint?.family || "other";
        const transport = endpoint?.transport || "http";
        const exampleModels = Array.from(
            new Set([
                ...(entry.model ? [entry.model] : []),
                ...(endpoint?.exampleModels || []),
                ...(provider?.modelDiscovery?.exampleModels || []),
            ]),
        );
        const model = entry.model || exampleModels[0] || "";
        const params: Record<string, string> = {};
        for (const [key, value] of Object.entries(entry.params || {})) {
            params[key] = String(value);
        }
        const adapter = String(params.aigcpanelAdapter || "").trim() || null;
        let url = "";
        let error = "";
        if (!adapter) {
            if (!provider) {
                error = `provider not found: ${String(entry.provider)}`;
            } else if (!endpoint) {
                error = `endpoint not found: ${String(entry.endpoint || "")}`;
            } else {
                try {
                    url = resolveConnectionFromCatalog(
                        entries,
                        entry.id,
                        model,
                    ).url;
                } catch (e: any) {
                    error = e?.message || String(e);
                }
            }
        }
        views.push({
            id: entry.id,
            label: entry.label || entry.id,
            providerId,
            endpointId: endpoint?.id || "",
            family,
            transport,
            protocol: endpoint?.protocol || "messages",
            apiStyle,
            chatSupported:
                !adapter &&
                family === "chat" &&
                transport === "http" &&
                ROUTERPLUS_CHAT_API_STYLES.includes(apiStyle),
            aigcFunction: adapter
                ? null
                : routerPlusAigcFunction(family, apiStyle),
            model,
            exampleModels,
            hasApiKey: !!entry.apiKey,
            url,
            params,
            adapter,
            ...(error ? { error } : {}),
        });
    }
    return views;
};

/** Resolve one connection by id from the file at call time (fresh API key). */
export const resolveRouterplusCatalogConnection = (
    connectionId: string,
    modelId?: string,
): Connection => {
    const entries = readRouterplusEntries();
    const entry = entries.find((one: any) => one.id === connectionId);
    if (!entry) {
        throw new Error(`RouterPlus connection not found: ${connectionId}`);
    }
    const { endpoint } = endpointForEntry(entry);
    const model =
        String(modelId || "").trim() ||
        entry.model ||
        endpoint?.exampleModels?.[0] ||
        "";
    return resolveConnectionFromCatalog(entries, connectionId, model);
};

const modelFetchWithTimeout = async (
    url: string,
    init?: { method?: string; headers?: Record<string, string> },
): Promise<any> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
        return await (globalThis as any).fetch(url, {
            ...(init || {}),
            signal: controller.signal,
        });
    } finally {
        clearTimeout(timer);
    }
};

export type RouterplusModelInfo = {
    id: string;
    displayName?: string | null;
};

export type RouterplusModelList = {
    models: RouterplusModelInfo[];
    source: "remote" | "example";
    warning?: string;
};

/**
 * Fetch the live model list for a connection using routerplus model discovery.
 * On any failure fall back to the example models from the catalog/file, so the
 * picker is still usable (and never blocks adding a model manually).
 */
export const listRouterplusCatalogModels = async (
    connectionId: string,
): Promise<RouterplusModelList> => {
    try {
        const models = await listModelsFromCatalog(
            readRouterplusEntries(),
            connectionId,
            modelFetchWithTimeout as any,
        );
        return {
            models: models.map((one) => ({
                id: one.id,
                displayName: one.displayName ?? null,
            })),
            source: "remote",
        };
    } catch (e: any) {
        let examples: RouterplusModelInfo[] = [];
        try {
            const view = routerplusConnectionViews().find(
                (one) => one.id === connectionId,
            );
            examples = (view?.exampleModels || []).map((id) => ({
                id,
                displayName: null,
            }));
        } catch (inner) {
            examples = [];
        }
        return {
            models: examples,
            source: "example",
            warning: e?.message || String(e),
        };
    }
};

/** Read the API key only in the main process (for an in-app adapter bridge). */
export const routerplusConnectionApiKey = (connectionId: string): string => {
    const entries = readRouterplusEntries();
    const entry = entries.find((one: any) => one.id === connectionId);
    if (!entry) {
        throw new Error(`RouterPlus connection not found: ${connectionId}`);
    }
    return String(entry.apiKey || "");
};

export type RouterplusChatInput = {
    connectionId: string;
    modelId: string;
    prompt: string;
    systemPrompt?: string | null;
    extra?: Record<string, any> | null;
};

/** Run a normalized routerplus chat call with the connection from config.json. */
export const routerplusChatFromCatalog = async (
    input: RouterplusChatInput,
): Promise<{ content: string; apiStyle: string }> => {
    const connection = resolveRouterplusCatalogConnection(
        input.connectionId,
        input.modelId,
    );
    const request: ChatRequest = {
        ...(input.extra || {}),
        system: input.systemPrompt || undefined,
        messages: [{ role: "user", content: input.prompt }],
    };
    const response = await callModel(connection, request);
    return {
        content: routerPlusResponseText(response),
        apiStyle: String(connection.apiStyle || ""),
    };
};
