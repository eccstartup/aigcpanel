import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramString, truncate } from "../util";
import { customBaseUrl, pickImageInput, requireSecret } from "./common";

const BASE_URL = "https://generativelanguage.googleapis.com";
const INTERACTIONS_URL = "/v1beta/interactions";
const DEFAULT_IMAGE_MODEL = "gemini-3-pro-image";
const DEFAULT_VIDEO_MODEL = "gemini-omni-1.2-flash";

const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    "x-goog-api-key": requireSecret(ctx, "apiKey"),
    "Content-Type": "application/json",
});

const imageParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.prompt",
        type: "textarea",
        placeholder: t("apiParam.imagePromptPlaceholder"),
        required: true,
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.imageModel || DEFAULT_IMAGE_MODEL,
    },
    {
        name: "aspectRatio",
        titleKey: "apiParam.aspectRatio",
        type: "select",
        defaultValue: "1:1",
        options: [
            { value: "1:1", labelKey: "apiOption.ratio11" },
            { value: "16:9", labelKey: "apiOption.ratio169" },
            { value: "9:16", labelKey: "apiOption.ratio916" },
            { value: "4:3", labelKey: "apiOption.ratio43" },
            { value: "3:4", labelKey: "apiOption.ratio34" },
        ],
    },
];

const extractImage = (res: any): string | null => {
    const parts = res?.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
        const inline = part?.inlineData || part?.inline_data;
        if (inline?.data) {
            return String(inline.data);
        }
    }
    return null;
};

const generateImage = async (
    ctx: ApiCallContext,
    data: any,
    image?: string | null,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const model = paramString(
        data,
        "model",
        ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
    );
    const parts: any[] = [{ text: prompt }];
    if (image) {
        parts.push({
            inlineData: {
                mimeType: ctx.media.imageMime(image),
                data: await ctx.media
                    .imageToDataUri(image, {
                        maxBytes: 10 * 1024 * 1024,
                        maxEdge: 2048,
                    })
                    .then((uri) => uri.split(",", 2)[1]),
            },
        });
    }
    const res = await httpJson({
        method: "POST",
        url:
            apiBase(ctx.config) +
            "/v1beta/models/" +
            encodeURIComponent(model) +
            ":generateContent",
        headers: headers(ctx),
        data: {
            contents: [{ role: "user", parts }],
            generationConfig: {
                responseModalities: ["IMAGE"],
                imageConfig: {
                    aspectRatio: paramString(data, "aspectRatio", "1:1"),
                },
            },
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    const base64 = extractImage(res);
    if (!base64) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return await ctx.media.writeBase64(base64, "png");
};

const videoParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.prompt",
        type: "textarea",
        placeholder: t("apiParam.promptPlaceholder"),
        required: true,
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.videoModel || DEFAULT_VIDEO_MODEL,
    },
    {
        name: "aspectRatio",
        titleKey: "apiParam.aspectRatio",
        type: "select",
        defaultValue: "16:9",
        options: [
            { value: "16:9", labelKey: "apiOption.ratio169" },
            { value: "9:16", labelKey: "apiOption.ratio916" },
        ],
    },
];

type VideoBlock = { data?: string; uri?: string };

const isVideoBlock = (block: any): boolean => {
    if (!block) {
        return false;
    }
    if (block.type === "video") {
        return true;
    }
    return String(block.mime_type || block.mimeType || "").startsWith("video/");
};

const extractVideo = (res: any): VideoBlock | null => {
    const blocks: any[] = [];
    for (const step of res?.steps || []) {
        blocks.push(...(step?.content || []));
    }
    for (const item of res?.outputs || res?.output || []) {
        if (item?.content) {
            blocks.push(
                ...(Array.isArray(item.content)
                    ? item.content
                    : [item.content]),
            );
        }
        blocks.push(item);
    }
    for (const block of blocks) {
        if (!isVideoBlock(block)) {
            continue;
        }
        const data =
            block?.data ||
            block?.inlineData?.data ||
            block?.inline_data?.data ||
            block?.content?.data;
        if (data) {
            return { data: String(data) };
        }
        const uri =
            block?.uri ||
            block?.file_uri ||
            block?.fileUri ||
            block?.content?.uri;
        if (uri) {
            return { uri: String(uri) };
        }
    }
    return null;
};

const saveVideo = async (
    ctx: ApiCallContext,
    block: VideoBlock,
): Promise<string> => {
    if (block.data) {
        return await ctx.media.writeBase64(block.data, "mp4");
    }
    if (block.uri) {
        let host = "";
        try {
            host = new URL(block.uri).host;
        } catch (e) {
            host = "";
        }
        const downloadHeaders =
            host === "generativelanguage.googleapis.com"
                ? { "x-goog-api-key": requireSecret(ctx, "apiKey") }
                : undefined;
        return await downloadToTemp(block.uri, "mp4", {
            headers: downloadHeaders,
            signal: ctx.signal,
            maxBytes: 1024 * 1024 * 1024,
        });
    }
    throw new ApiError("vendor", {
        message: t("apiError.emptyResult", { label: "video" }),
    });
};

const generateVideo = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const model = paramString(
        data,
        "model",
        ctx.config.videoModel || DEFAULT_VIDEO_MODEL,
    );
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + INTERACTIONS_URL,
        headers: headers(ctx),
        data: {
            model,
            input: prompt,
            response_format: {
                type: "video",
                aspect_ratio: paramString(data, "aspectRatio", "16:9"),
            },
            background: true,
            store: false,
        },
        signal: ctx.signal,
        timeout: 300_000,
    });
    let final = res;
    if (!extractVideo(res)) {
        const id = res?.id || res?.interaction_id || res?.name;
        if (!id) {
            throw new ApiError("vendor", {
                detail: truncate(JSON.stringify(res)),
            });
        }
        final = await poll(
            async () => {
                const current = await httpJson({
                    method: "GET",
                    url:
                        apiBase(ctx.config) +
                        INTERACTIONS_URL +
                        "/" +
                        encodeURIComponent(String(id)),
                    headers: headers(ctx),
                    signal: ctx.signal,
                    timeout: 60_000,
                });
                const status = String(
                    current?.status || current?.state || "",
                ).toLowerCase();
                if (
                    status === "failed" ||
                    status === "error" ||
                    status === "cancelled" ||
                    status === "canceled"
                ) {
                    throw new ApiError("vendor", {
                        detail:
                            current?.error?.message ||
                            truncate(JSON.stringify(current)),
                    });
                }
                return extractVideo(current) ? current : null;
            },
            {
                interval: 5000,
                timeout: 30 * 60_000,
                signal: ctx.signal,
            },
        );
    }
    const block = extractVideo(final);
    if (!block) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "video" }),
        });
    }
    return await saveVideo(ctx, block);
};

const gemini: ApiProviderDefinition = {
    id: "gemini",
    titleKey: "apiProvider.gemini.title",
    descriptionKey: "apiProvider.gemini.desc",
    group: "global",
    docsUrl: "https://ai.google.dev/gemini-api/docs",
    accent: "#4285F4",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: BASE_URL,
            helpKey: "apiField.baseUrlHelp",
        },
        {
            name: "imageModel",
            titleKey: "apiField.defaultImageModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_MODEL,
            advanced: true,
        },
        {
            name: "videoModel",
            titleKey: "apiField.defaultVideoModel",
            type: "input",
            defaultValue: DEFAULT_VIDEO_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params: imageParams,
            run: async (ctx, data) => await generateImage(ctx, data),
            test: async (ctx) => {
                const startedAt = Date.now();
                await httpJson({
                    method: "GET",
                    url: apiBase(ctx.config) + "/v1beta/models",
                    headers: headers(ctx),
                    signal: ctx.signal,
                    timeout: 30_000,
                });
                return {
                    ok: true,
                    verified: true,
                    message: t("apiProvider.testSuccess"),
                    latency: Date.now() - startedAt,
                };
            },
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params: imageParams,
            run: async (ctx, data) => {
                const image = await pickImageInput(
                    ctx,
                    data?.image || data?.images,
                );
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                return await generateImage(ctx, data, image);
            },
        },
        {
            function: "textToVideo",
            titleKey: "apiCapability.textToVideo",
            params: videoParams,
            run: async (ctx, data) => await generateVideo(ctx, data),
        },
    ],
};

export default gemini;
