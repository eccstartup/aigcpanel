import fs from "node:fs";
import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramBool, paramNumber, paramString } from "../util";
import { pickImageInput, requireSecret } from "./common";

const BASE_CN = "https://api-beijing.klingai.com";
const BASE_SG = "https://api-singapore.klingai.com";
const DEFAULT_MODEL = "kling-v2.6";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

const baseUrl = (config: ApiConfig): string => {
    if (config.baseUrl === "sg") {
        return BASE_SG;
    }
    if (
        typeof config.baseUrl === "string" &&
        /^https?:\/\//.test(config.baseUrl)
    ) {
        return config.baseUrl.replace(/\/+$/, "");
    }
    return BASE_CN;
};

const request = async (
    ctx: ApiCallContext,
    method: "GET" | "POST",
    path: string,
    body?: any,
): Promise<any> => {
    const key = requireSecret(ctx, "apiKey");
    const res = await httpJson({
        method,
        url: baseUrl(ctx.config) + path,
        headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
        },
        data: body,
        signal: ctx.signal,
        timeout: 120_000,
    });
    if (!res || (res.code !== undefined && Number(res.code) !== 0)) {
        throw new ApiError("vendor", {
            vendorCode: res?.code,
            detail: res?.message || JSON.stringify(res || {}),
        });
    }
    return res.data;
};

const createVideo = async (
    ctx: ApiCallContext,
    path: string,
    body: any,
): Promise<string> => {
    const data = await request(ctx, "POST", path, body);
    if (!data?.task_id) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "task_id" }),
        });
    }
    return String(data.task_id);
};

const waitVideo = async (
    ctx: ApiCallContext,
    path: string,
    taskId: string,
): Promise<string> => {
    return await poll(
        async () => {
            const data = await request(ctx, "GET", `${path}/${taskId}`);
            const status = String(data?.task_status || "");
            if (status === "failed") {
                throw new ApiError("vendor", {
                    detail: data?.task_status_msg || "task failed",
                });
            }
            if (status !== "succeed") {
                return null;
            }
            return data?.task_result?.videos?.[0]?.url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    ).then(async (url) => {
        return await downloadToTemp(url, "mp4", {
            signal: ctx.signal,
            maxBytes: 1024 * 1024 * 1024,
        });
    });
};

const modelParam = (config: ApiConfig): ApiParamDef => ({
    name: "model",
    titleKey: "apiParam.model",
    type: "input",
    defaultValue: config.model || DEFAULT_MODEL,
});

const modeParam = (): ApiParamDef => ({
    name: "mode",
    titleKey: "apiParam.mode",
    type: "select",
    defaultValue: "std",
    options: [
        { value: "std", labelKey: "apiOption.std" },
        { value: "pro", labelKey: "apiOption.pro" },
    ],
});

const aspectParam = (): ApiParamDef => ({
    name: "aspectRatio",
    titleKey: "apiParam.aspectRatio",
    type: "select",
    defaultValue: "16:9",
    options: [
        { value: "16:9", labelKey: "apiOption.ratio169" },
        { value: "9:16", labelKey: "apiOption.ratio916" },
        { value: "1:1", labelKey: "apiOption.ratio11" },
    ],
});

const videoParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.prompt",
        type: "textarea",
        placeholder: t("apiParam.promptPlaceholder"),
        required: true,
    },
    {
        name: "negativePrompt",
        titleKey: "apiParam.negativePrompt",
        type: "textarea",
        placeholder: t("apiParam.negativePromptPlaceholder"),
    },
    modelParam(config),
    modeParam(),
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
    aspectParam(),
    {
        name: "cfgScale",
        titleKey: "apiParam.cfgScale",
        type: "inputNumber",
        defaultValue: 0.5,
        min: 0,
        max: 1,
        step: 0.1,
    },
    {
        name: "seed",
        titleKey: "apiParam.seed",
        type: "inputNumber",
        min: 0,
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

const runVideo = async (
    ctx: ApiCallContext,
    data: any,
    imagePath?: string | null,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt && !imagePath) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const body: any = {
        model_name: paramString(
            data,
            "model",
            ctx.config.model || DEFAULT_MODEL,
        ),
        prompt: prompt || undefined,
        negative_prompt: paramString(data, "negativePrompt", "") || undefined,
        mode: paramString(data, "mode", "std"),
        duration: paramString(data, "duration", "5"),
        aspect_ratio: paramString(data, "aspectRatio", "16:9"),
        cfg_scale: paramNumber(data, "cfgScale", 0.5, 0, 1),
        watermark: paramBool(data, "watermark", false),
    };
    const seed = paramNumber(data, "seed", -1);
    if (seed >= 0) {
        body.seed = seed;
    }
    let path = "/v1/videos/text2video";
    if (imagePath) {
        path = "/v1/videos/image2video";
        body.image = fs.readFileSync(imagePath).toString("base64");
    }
    const taskId = await createVideo(ctx, path, body);
    return await waitVideo(ctx, path, taskId);
};

const kling: ApiProviderDefinition = {
    id: "kling",
    titleKey: "apiProvider.kling.title",
    descriptionKey: "apiProvider.kling.desc",
    group: "cn",
    docsUrl: "https://app.klingai.com/cn/dev/document-api",
    accent: "#111827",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.kling.keyHelp",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.region",
            type: "select",
            defaultValue: "cn",
            options: [
                { value: "cn", labelKey: "apiOption.regionCn" },
                { value: "sg", labelKey: "apiOption.regionSg" },
            ],
            helpKey: "apiProvider.kling.regionHelp",
        },
        {
            name: "model",
            titleKey: "apiField.defaultModel",
            type: "input",
            defaultValue: DEFAULT_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params: (config) => [modelParam(config), modeParam()],
            run: async (ctx, data) => {
                const video = data?.video ? String(data.video) : "";
                const audio = data?.audio ? String(data.audio) : "";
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
                const image = await ctx.media.firstFrame(video, {
                    maxEdge: 1536,
                });
                if (fs.statSync(image).size > MAX_IMAGE_BYTES) {
                    throw new ApiError("fileTooLarge", {
                        detail: `image > ${MAX_IMAGE_BYTES}`,
                    });
                }
                const sound = await ctx.media.prepareAudio(audio, {
                    maxSeconds: 300,
                    maxBytes: MAX_AUDIO_BYTES,
                });
                const body = {
                    model_name: paramString(
                        data,
                        "model",
                        ctx.config.model || DEFAULT_MODEL,
                    ),
                    mode: paramString(data, "mode", "std"),
                    image: fs.readFileSync(image).toString("base64"),
                    sound: fs.readFileSync(sound).toString("base64"),
                };
                const taskId = await createVideo(
                    ctx,
                    "/v1/videos/avatar",
                    body,
                );
                return await waitVideo(ctx, "/v1/videos/avatar", taskId);
            },
            test: async (ctx) => {
                const startedAt = Date.now();
                const key = requireSecret(ctx, "apiKey");
                await httpJson({
                    method: "GET",
                    url: baseUrl(ctx.config) + "/v1/videos/text2video",
                    params: { pageNum: 1, pageSize: 1 },
                    headers: { Authorization: `Bearer ${key}` },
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
            run: async (ctx, data) => await runVideo(ctx, data),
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
                return await runVideo(ctx, data, image);
            },
        },
    ],
};

export default kling;
