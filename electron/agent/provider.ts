import { resolveRouterPlusConnection } from "../../src/lib/routerplusConnection";
import { resolveRouterplusCatalogConnection } from "../lib/routerplusConfig";

/**
 * Model injection for the OpenCode copywriting agent.
 * The app owns the model list, so the agent host is handed one
 * OpenAI-compatible provider per run instead of reading a global config.
 */

export type AgentProvider = {
    type: string;
    apiUrl: string;
    apiHost: string;
    apiPath: string;
    apiKey: string;
    modelId: string;
    routerplus?: {
        connectionId?: string;
        providerId?: string;
        endpointId?: string;
        params?: Record<string, string>;
    };
};

/**
 * OpenCode provider packages and the URL suffix they append themselves.
 * routerplus (connection.url) includes that suffix, so we strip it for baseURL.
 */
const ROUTERPLUS_AGENT_PACKAGES: Record<
    string,
    { packageName: string; suffix: RegExp }
> = {
    anthropic_messages: {
        packageName: "@opencode/ai/providers/anthropic",
        suffix: /\/messages(?:\?.*)?$/,
    },
    openai_chat_completions: {
        packageName: "@opencode/ai/providers/openai-compatible",
        suffix: /\/chat\/completions(?:\?.*)?$/,
    },
    openai_responses: {
        packageName: "@opencode/ai/providers/openai-compatible-responses",
        suffix: /\/responses(?:\?.*)?$/,
    },
    gemini_generate_content: {
        packageName: "@opencode/ai/providers/google",
        suffix: /\/models\/[^/]+:[^/?]+(?:\?.*)?$/,
    },
};

export const resolveRouterPlusAgentConfig = (provider: AgentProvider) => {
    const rp = provider.routerplus!;
    const conn = rp.connectionId
        ? resolveRouterplusCatalogConnection(rp.connectionId, provider.modelId)
        : resolveRouterPlusConnection({
              providerId: rp.providerId || "",
              endpointId: rp.endpointId || "",
              apiKey: provider.apiKey,
              modelId: provider.modelId,
              params: rp.params || {},
          });
    const style = String(conn.apiStyle || "");
    const def = ROUTERPLUS_AGENT_PACKAGES[style];
    if (!def) {
        throw new Error(
            `RouterPlus Agent does not support API style: ${style || "unknown"}`,
        );
    }
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(conn.headers || {})) {
        if (key.toLowerCase() === "content-type") continue;
        headers[key] = String(value);
    }
    let baseURL = conn.url;
    if (def.suffix.test(baseURL)) {
        baseURL = baseURL.replace(def.suffix, "");
    } else {
        baseURL = conn.baseUrl || baseURL;
    }
    return {
        packageName: def.packageName,
        baseURL,
        headers,
    };
};

export const PROVIDER_ID = "aigcpanel";
export const MODEL_ID = "default";

export type SdkModules = {
    OpenCode: any;
    Plugin: any;
    Provider: any;
    Model: any;
};

/**
 * Load the SDK through a variable specifier so the CJS worker bundle keeps a
 * real dynamic import; rolling it into require() would fail on ESM-only packages.
 */
export const loadSdk = async (): Promise<SdkModules> => {
    const sdkPackage = "@opencode/sdk";
    const pluginPackage = "@opencode/plugin";
    try {
        const { OpenCode }: any = await import(sdkPackage);
        const { Plugin, Provider, Model }: any = await import(pluginPackage);
        return { OpenCode, Plugin, Provider, Model };
    } catch (error: any) {
        const message = String(error?.message || error);
        if (message.includes("@opencode")) {
            throw new Error(
                "OpenCode SDK 未安装：当前应用缺少 node_modules/@opencode。请在源码目录运行 npm install 后重新打包并安装。",
            );
        }
        throw error;
    }
};

export const resolveBaseUrl = (provider: AgentProvider) => {
    let url = (provider.apiHost || "").trim() || (provider.apiUrl || "").trim();
    url = url.replace(/\/+$/, "").replace(/\/chat\/completions(\?.*)?$/i, "");
    if (!url) return "";
    const apiPath = provider.apiPath ?? "/v1";
    if (!/\/v\d+[a-z0-9]*(\/|$)/i.test(url)) {
        url += apiPath;
    }
    return url;
};

export const createProviderPlugin = async (
    provider: AgentProvider,
    hint: string,
) => {
    const { Plugin, Provider, Model } = await loadSdk();
    const modelId = provider.modelId || MODEL_ID;
    let baseURL = resolveBaseUrl(provider);
    let packageName = "@opencode/ai/providers/openai-compatible";
    let apiKey: string | false = provider.apiKey;
    let requestHeaders: Record<string, string> = provider.apiKey
        ? { Authorization: `Bearer ${provider.apiKey}` }
        : {};
    if (provider.routerplus) {
        const rp = resolveRouterPlusAgentConfig(provider);
        baseURL = rp.baseURL;
        packageName = rp.packageName;
        apiKey = false;
        requestHeaders = rp.headers;
    }
    if (!baseURL) {
        throw new Error(hint || "Model API host is empty");
    }
    return Plugin.define({
        id: "aigcpanel-provider",
        async setup(ctx: any) {
            await ctx.provider.transform((editor: any) => {
                editor.add({
                    info: {
                        ...Provider.Info.empty(Provider.ID.make(PROVIDER_ID)),
                        name: "AIGCPanel",
                        activation: "enabled",
                        package: packageName,
                        settings: {
                            baseURL,
                            apiKey,
                            timeout: 120000,
                        },
                        request: {
                            settings: {},
                            headers: requestHeaders,
                            body: {},
                        },
                    },
                    models: [
                        {
                            ...Model.Info.default(
                                Provider.ID.make(PROVIDER_ID),
                                Model.ID.make(modelId),
                            ),
                            name: modelId,
                        },
                    ],
                });
            });
        },
    });
};
