import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramBool, paramNumber, paramString, truncate } from "../util";
import {
    customBaseUrl,
    ensureUrl,
    pickImageInput,
    requireSecret,
} from "./common";

const BASE_URL = "https://queue.fal.run";
const DEFAULT_IMAGE_MODEL = "fal-ai/flux/dev";
const DEFAULT_IMAGE_EDIT_MODEL = "fal-ai/flux/dev/image-to-image";
const DEFAULT_VIDEO_MODEL = "fal-ai/kling-video/v2.5-turbo/pro/text-to-video";
const DEFAULT_I2V_MODEL = "fal-ai/kling-video/v2.5-turbo/pro/image-to-video";
const DEFAULT_AVATAR_MODEL = "fal-ai/bytedance/omnihuman/v1.5";

const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Key ${requireSecret(ctx, "apiKey")}`,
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
        name: "size",
        titleKey: "apiParam.size",
        type: "select",
        defaultValue: "square_hd",
        options: [
            { value: "square_hd", labelKey: "apiOption.size1kSquare" },
            { value: "landscape_16_9", labelKey: "apiOption.size16x9" },
            { value: "portrait_16_9", labelKey: "apiOption.size9x16" },
        ],
    },
    {
        name: "seed",
        titleKey: "apiParam.seed",
        type: "inputNumber",
        min: 0,
        max: 2147483647,
        opt: ["seed"],
    },
];

const editParams = (config: ApiConfig): ApiParamDef[] => [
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
        defaultValue: config.imageEditModel || DEFAULT_IMAGE_EDIT_MODEL,
    },
    {
        name: "strength",
        titleKey: "apiParam.strength",
        type: "slider",
        defaultValue: 0.85,
        min: 0,
        max: 1,
        step: 0.05,
    },
];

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
        name: "duration",
        titleKey: "apiParam.duration",
        type: "select",
        defaultValue: "5",
        options: [
            { value: "5", labelKey: "apiOption.seconds5" },
            { value: "10", labelKey: "apiOption.seconds10" },
        ],
    },
    {
        name: "aspectRatio",
        titleKey: "apiParam.aspectRatio",
        type: "select",
        defaultValue: "16:9",
        options: [
            { value: "16:9", labelKey: "apiOption.ratio169" },
            { value: "9:16", labelKey: "apiOption.ratio916" },
            { value: "1:1", labelKey: "apiOption.ratio11" },
        ],
    },
    {
        name: "negativePrompt",
        titleKey: "apiParam.negativePrompt",
        type: "input",
        placeholder: t("apiParam.negativePromptPlaceholder"),
    },
];

const avatarParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.promptOptional",
        type: "textarea",
        placeholder: t("apiParam.promptPlaceholder"),
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.avatarModel || DEFAULT_AVATAR_MODEL,
    },
    {
        name: "resolution",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "720p",
        options: [
            { value: "720p", labelKey: "apiOption.res720" },
            { value: "1080p", labelKey: "apiOption.res1080" },
        ],
    },
    {
        name: "turboMode",
        titleKey: "apiParam.turboMode",
        type: "switch",
        defaultValue: false,
    },
];

const extractUrl = (res: any, kind: "image" | "video"): string | null => {
    const candidates =
        kind === "image"
            ? [
                  res?.images?.[0]?.url,
                  res?.image?.url,
                  res?.output?.images?.[0]?.url,
                  res?.data?.images?.[0]?.url,
                  res?.output?.image?.url,
              ]
            : [
                  res?.video?.url,
                  res?.videos?.[0]?.url,
                  res?.output?.video?.url,
                  res?.output?.videos?.[0]?.url,
                  res?.data?.video?.url,
              ];
    return candidates.find((item) => typeof item === "string" && item) || null;
};

const runModel = async (
    ctx: ApiCallContext,
    model: string,
    input: any,
    kind: "image" | "video",
): Promise<string> => {
    const path = model.replace(/^\/+/, "");
    const submitted = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/" + path,
        headers: headers(ctx),
        data: input,
        signal: ctx.signal,
        timeout: 180_000,
    });
    const requestId = submitted?.request_id;
    if (!requestId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(submitted)),
        });
    }
    const statusUrl =
        submitted.status_url ||
        `${apiBase(ctx.config)}/${path}/requests/${requestId}/status`;
    const responseUrl =
        submitted.response_url ||
        `${apiBase(ctx.config)}/${path}/requests/${requestId}`;
    await poll(
        async () => {
            const statusRes = await httpJson({
                method: "GET",
                url: statusUrl,
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(statusRes?.status || "").toUpperCase();
            if (["FAILED", "ERROR", "CANCELLED"].includes(status)) {
                throw new ApiError("vendor", {
                    detail: truncate(JSON.stringify(statusRes)),
                });
            }
            return status === "COMPLETED" ? true : null;
        },
        { interval: 3000, timeout: 30 * 60_000, signal: ctx.signal },
    );
    const result = await httpJson({
        method: "GET",
        url: responseUrl,
        headers: headers(ctx),
        signal: ctx.signal,
        timeout: 120_000,
    });
    const url = extractUrl(result, kind);
    if (!url) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(result)),
        });
    }
    return await downloadToTemp(
        ensureUrl(url, kind),
        kind === "image" ? "png" : "mp4",
        {
            signal: ctx.signal,
            maxBytes: kind === "image" ? 200 * 1024 * 1024 : 1024 * 1024 * 1024,
        },
    );
};

const imageInput = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string | null> => {
    const file = await pickImageInput(ctx, data?.images || data?.image);
    if (!file) {
        return null;
    }
    return await ctx.media.fileToDataUri(file, ctx.media.imageMime(file));
};

const fal: ApiProviderDefinition = {
    id: "fal",
    titleKey: "apiProvider.fal.title",
    descriptionKey: "apiProvider.fal.desc",
    group: "global",
    docsUrl: "https://fal.ai/models",
    accent: "#EC4899",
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
            name: "imageEditModel",
            titleKey: "apiField.defaultImageEditModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_EDIT_MODEL,
            advanced: true,
        },
        {
            name: "videoModel",
            titleKey: "apiField.defaultVideoModel",
            type: "input",
            defaultValue: DEFAULT_VIDEO_MODEL,
            advanced: true,
        },
        {
            name: "i2vModel",
            titleKey: "apiField.defaultI2vModel",
            type: "input",
            defaultValue: DEFAULT_I2V_MODEL,
            advanced: true,
        },
        {
            name: "avatarModel",
            titleKey: "apiField.defaultAvatarModel",
            type: "input",
            defaultValue: DEFAULT_AVATAR_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params: avatarParams,
            run: async (ctx, data) => {
                const video = String(data?.video || "");
                const audio = String(data?.audio || "");
                if (!video) {
                    throw new ApiError("config", {
                        message: t("apiError.videoRequired"),
                    });
                }
                if (!audio) {
                    throw new ApiError("config", {
                        message: t("apiError.audioRequired"),
                    });
                }
                const resolution = paramString(data, "resolution", "720p");
                // OmniHuman v1.5: 720p 支持 60 秒以内，1080p 支持 30 秒以内。
                const maxSeconds = resolution === "1080p" ? 29.5 : 59.5;
                const image = await ctx.media.imageToDataUri(video, {
                    maxBytes: 5 * 1024 * 1024,
                    maxEdge: 2048,
                });
                const sound = await ctx.media.prepareAudio(audio, {
                    maxSeconds,
                    maxBytes: 10 * 1024 * 1024,
                });
                const input: any = {
                    image_url: image,
                    audio_url: ctx.media.fileToDataUri(
                        sound,
                        ctx.media.audioMime(sound),
                    ),
                    resolution,
                    turbo_mode: paramBool(data, "turboMode", false),
                };
                const prompt = String(data?.prompt || "").trim();
                if (prompt) {
                    input.prompt = prompt;
                }
                return await runModel(
                    ctx,
                    paramString(
                        data,
                        "model",
                        ctx.config.avatarModel || DEFAULT_AVATAR_MODEL,
                    ),
                    input,
                    "video",
                );
            },
        },
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params: imageParams,
            run: async (ctx, data) => {
                const prompt = String(data?.prompt || "").trim();
                if (!prompt) {
                    throw new ApiError("config", {
                        message: t("apiError.promptRequired"),
                    });
                }
                return await runModel(
                    ctx,
                    paramString(
                        data,
                        "model",
                        ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
                    ),
                    {
                        prompt,
                        image_size: paramString(data, "size", "square_hd"),
                    },
                    "image",
                );
            },
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params: editParams,
            run: async (ctx, data) => {
                const prompt = String(data?.prompt || "").trim();
                if (!prompt) {
                    throw new ApiError("config", {
                        message: t("apiError.promptRequired"),
                    });
                }
                const image = await imageInput(ctx, data);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                return await runModel(
                    ctx,
                    paramString(
                        data,
                        "model",
                        ctx.config.imageEditModel || DEFAULT_IMAGE_EDIT_MODEL,
                    ),
                    {
                        prompt,
                        image_url: image,
                        strength: paramNumber(data, "strength", 0.85, 0, 1),
                    },
                    "image",
                );
            },
        },
        {
            function: "textToVideo",
            titleKey: "apiCapability.textToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const prompt = String(data?.prompt || "").trim();
                if (!prompt) {
                    throw new ApiError("config", {
                        message: t("apiError.promptRequired"),
                    });
                }
                const input: any = {
                    prompt,
                    duration: paramString(data, "duration", "5"),
                    aspect_ratio: paramString(data, "aspectRatio", "16:9"),
                };
                const negativePrompt = paramString(
                    data,
                    "negativePrompt",
                    "",
                ).trim();
                if (negativePrompt) {
                    input.negative_prompt = negativePrompt;
                }
                return await runModel(
                    ctx,
                    paramString(
                        data,
                        "model",
                        ctx.config.videoModel || DEFAULT_VIDEO_MODEL,
                    ),
                    input,
                    "video",
                );
            },
        },
        {
            function: "imageToVideo",
            titleKey: "apiCapability.imageToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const image = await imageInput(ctx, data);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                const input: any = {
                    prompt: String(data?.prompt || "").trim(),
                    image_url: image,
                    duration: paramString(data, "duration", "5"),
                    aspect_ratio: paramString(data, "aspectRatio", "16:9"),
                };
                return await runModel(
                    ctx,
                    paramString(
                        data,
                        "model",
                        ctx.config.i2vModel || DEFAULT_I2V_MODEL,
                    ),
                    input,
                    "video",
                );
            },
        },
    ],
};

export default fal;
