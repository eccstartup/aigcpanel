import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramBool, paramString, truncate } from "../util";
import {
    customBaseUrl,
    ensureUrl,
    pickImageInput,
    requireSecret,
} from "./common";

const BASE_URL = "https://open.bigmodel.cn/api/paas/v4";
const DEFAULT_IMAGE_MODEL = "cogview-4-250304";
const DEFAULT_VIDEO_MODEL = "cogvideox-flash";

const apiBase = (config: ApiConfig): string => {
    let base = customBaseUrl(config, BASE_URL);
    if (!/\/v\d+$/i.test(base)) {
        base += "/api/paas/v4";
    }
    return base;
};

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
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
        defaultValue: "1024x1024",
        options: [
            { value: "1024x1024", labelKey: "apiOption.sizeSmallSquare" },
            { value: "1344x768", labelKey: "apiOption.sizeLandscape" },
            { value: "768x1344", labelKey: "apiOption.sizePortrait" },
            { value: "1440x720", labelKey: "apiOption.size16x9" },
            { value: "720x1440", labelKey: "apiOption.size9x16" },
        ],
    },
    {
        name: "watermark",
        titleKey: "apiParam.watermark",
        type: "switch",
        defaultValue: false,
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
        name: "size",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "1920x1080",
        options: [
            { value: "1920x1080", labelKey: "apiOption.res1080" },
            { value: "1080x1920", labelKey: "apiOption.res720Portrait" },
            { value: "1024x1024", labelKey: "apiOption.sizeSmallSquare" },
        ],
    },
    {
        name: "quality",
        titleKey: "apiParam.quality",
        type: "select",
        defaultValue: "quality",
        options: [
            { value: "quality", labelKey: "apiOption.qualityHigh" },
            { value: "speed", labelKey: "apiOption.qualityLow" },
        ],
    },
    {
        name: "withAudio",
        titleKey: "apiParam.withAudio",
        type: "switch",
        defaultValue: false,
    },
];

const generateImage = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/generations",
        headers: headers(ctx),
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
            ),
            prompt,
            size: paramString(data, "size", "1024x1024"),
            watermark_enabled: paramBool(data, "watermark", false),
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    const item = res?.data?.[0];
    const url = item?.url;
    if (!url) {
        if (item?.b64_json) {
            return await ctx.media.writeBase64(String(item.b64_json), "png");
        }
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return await downloadToTemp(url, "png", {
        signal: ctx.signal,
        maxBytes: 200 * 1024 * 1024,
    });
};

const submitVideo = async (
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
    const body: any = {
        model: paramString(
            data,
            "model",
            ctx.config.videoModel || DEFAULT_VIDEO_MODEL,
        ),
        prompt,
        quality: paramString(data, "quality", "quality"),
        with_audio: paramBool(data, "withAudio", false),
        size: paramString(data, "size", "1920x1080"),
        fps: 30,
    };
    if (image) {
        body.image_url = image;
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/videos/generations",
        headers: headers(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 180_000,
    });
    const taskId = res?.id || res?.request_id;
    if (!taskId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(taskId);
};

const waitVideo = async (
    ctx: ApiCallContext,
    taskId: string,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url:
                    apiBase(ctx.config) +
                    "/async-result/" +
                    encodeURIComponent(taskId),
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(
                res?.task_status || res?.status || "",
            ).toUpperCase();
            if (["FAIL", "FAILED", "ERROR"].includes(status)) {
                throw new ApiError("vendor", {
                    detail:
                        res?.error?.message ||
                        res?.message ||
                        truncate(JSON.stringify(res)),
                });
            }
            if (status !== "SUCCESS" && status !== "SUCCEEDED") {
                return null;
            }
            const videos = Array.isArray(res?.video_result)
                ? res.video_result
                : [];
            return (
                videos[0]?.url ||
                res?.data?.[0]?.url ||
                res?.video_url ||
                null
            );
        },
        { interval: 5000, timeout: 30 * 60_000, signal: ctx.signal },
    );
    return await downloadToTemp(ensureUrl(url, "video"), "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const imageDataUri = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string | null> => {
    const file = await pickImageInput(ctx, data?.images || data?.image);
    if (!file) {
        return null;
    }
    return await ctx.media.fileToDataUri(file, ctx.media.imageMime(file));
};

const zhipu: ApiProviderDefinition = {
    id: "zhipu",
    titleKey: "apiProvider.zhipu.title",
    descriptionKey: "apiProvider.zhipu.desc",
    group: "cn",
    docsUrl: "https://docs.bigmodel.cn/",
    accent: "#2563EB",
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
                    url: apiBase(ctx.config) + "/models",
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
            function: "textToVideo",
            titleKey: "apiCapability.textToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const taskId = await submitVideo(ctx, data);
                return await waitVideo(ctx, taskId);
            },
        },
        {
            function: "imageToVideo",
            titleKey: "apiCapability.imageToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const image = await imageDataUri(ctx, data);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                const taskId = await submitVideo(ctx, data, image);
                return await waitVideo(ctx, taskId);
            },
        },
    ],
};

export default zhipu;
