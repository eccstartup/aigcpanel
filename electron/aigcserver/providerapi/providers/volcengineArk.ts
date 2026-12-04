import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramBool, paramString, truncate } from "../util";
import { customBaseUrl, ensureUrl, pickImageInput, requireSecret } from "./common";

const BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);
const DEFAULT_IMAGE_MODEL = "doubao-seedream-4-0-250828";
const DEFAULT_VIDEO_MODEL = "doubao-seedance-1-0-pro-250528";

const header = (ctx: ApiCallContext) => ({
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
        defaultValue: "2048x2048",
        options: [
            { value: "2048x2048", labelKey: "apiOption.size1kSquare" },
            { value: "2048x1152", labelKey: "apiOption.size16x9" },
            { value: "1152x2048", labelKey: "apiOption.size9x16" },
            { value: "1024x1024", labelKey: "apiOption.sizeSmallSquare" },
        ],
    },
    {
        name: "seed",
        titleKey: "apiParam.seed",
        type: "inputNumber",
        min: -1,
        max: 2147483647,
        opt: ["seed"],
    },
    {
        name: "watermark",
        titleKey: "apiParam.watermark",
        type: "switch",
        defaultValue: false,
    },
];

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
    const body: any = {
        model: paramString(
            data,
            "model",
            ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
        ),
        prompt,
        size: paramString(data, "size", "2048x2048"),
        response_format: "b64_json",
        watermark: paramBool(data, "watermark", false),
    };
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        body.seed = seed;
    }
    if (image) {
        body.image = await ctx.media.imageToDataUri(image, {
            maxBytes: 10 * 1024 * 1024,
            maxEdge: 2048,
        });
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/generations",
        headers: header(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 300_000,
    });
    const item = res?.data?.[0];
    if (!item) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    if (item.b64_json) {
        return await ctx.media.writeBase64(item.b64_json, "png");
    }
    if (item.url) {
        return await downloadToTemp(item.url, "png", {
            signal: ctx.signal,
            maxBytes: 100 * 1024 * 1024,
        });
    }
    throw new ApiError("vendor", {
        message: t("apiError.emptyResult", { label: "image" }),
    });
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
        name: "resolution",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "720p",
        options: [
            { value: "480p", labelKey: "apiOption.res480" },
            { value: "720p", labelKey: "apiOption.res720" },
            { value: "1080p", labelKey: "apiOption.res1080" },
        ],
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
        name: "watermark",
        titleKey: "apiParam.watermark",
        type: "switch",
        defaultValue: false,
    },
];

const createVideo = async (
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
    const content: any[] = [
        {
            type: "text",
            text:
                prompt +
                ` --resolution ${paramString(
                    data,
                    "resolution",
                    "720p",
                )} --ratio ${paramString(
                    data,
                    "aspectRatio",
                    "16:9",
                )} --duration ${paramString(
                    data,
                    "duration",
                    "5",
                )} --watermark ${paramBool(data, "watermark", false)}`,
        },
    ];
    if (image) {
        content.push({
            type: "image_url",
            image_url: {
                url: await ctx.media.imageToDataUri(image, {
                    maxBytes: 10 * 1024 * 1024,
                    maxEdge: 2048,
                }),
            },
            role: "first_frame",
        });
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/contents/generations/tasks",
        headers: header(ctx),
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.videoModel || DEFAULT_VIDEO_MODEL,
            ),
            content,
        },
        signal: ctx.signal,
        timeout: 180_000,
    });
    if (!res?.id) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(res.id);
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
                    "/contents/generations/tasks/" +
                    encodeURIComponent(taskId),
                headers: header(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(res?.status || "").toLowerCase();
            if (status === "failed" || status === "cancelled") {
                throw new ApiError("vendor", {
                    detail:
                        res?.error?.message || truncate(JSON.stringify(res)),
                });
            }
            if (status !== "succeeded") {
                return null;
            }
            return res?.content?.video_url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    return await downloadToTemp(ensureUrl(url, "video"), "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const volcengineArk: ApiProviderDefinition = {
    id: "volcengineArk",
    titleKey: "apiProvider.volcengineArk.title",
    descriptionKey: "apiProvider.volcengineArk.desc",
    group: "cn",
    docsUrl: "https://www.volcengine.com/docs/82379",
    accent: "#2563EB",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.volcengineArk.keyHelp",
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
            titleKey: "apiField.imageModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_MODEL,
            advanced: true,
        },
        {
            name: "videoModel",
            titleKey: "apiField.videoModel",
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
                const sampleUrl = await generateImage(ctx, {
                    prompt: t("apiProvider.testImagePrompt"),
                    param: {
                        model: ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
                        size: "1024x1024",
                    },
                });
                return {
                    ok: true,
                    verified: true,
                    message: t("apiProvider.testSuccess"),
                    latency: Date.now() - startedAt,
                    sampleUrl,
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
            run: async (ctx, data) => {
                const taskId = await createVideo(ctx, data);
                return await waitVideo(ctx, taskId);
            },
        },
        {
            function: "imageToVideo",
            titleKey: "apiCapability.imageToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const image = await pickImageInput(ctx, data?.images);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                const taskId = await createVideo(ctx, data, image);
                return await waitVideo(ctx, taskId);
            },
        },
    ],
};

export default volcengineArk;
