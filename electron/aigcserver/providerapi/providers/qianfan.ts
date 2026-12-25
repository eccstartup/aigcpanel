import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramString, truncate } from "../util";
import { customBaseUrl, readBase64, requireSecret } from "./common";

const BASE_URL = "https://qianfan.baidubce.com/v2";
const DEFAULT_IMAGE_MODEL = "irag-1.0";
const AVATAR_MODEL = "K-Avatar";

const apiBase = (config: ApiConfig): string => {
    let base = customBaseUrl(config, BASE_URL);
    if (!/\/v\d+$/i.test(base)) {
        base += "/v2";
    }
    return base;
};

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
    "Content-Type": "application/json",
});

const params = (config: ApiConfig): ApiParamDef[] => [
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
            { value: "1280x720", labelKey: "apiOption.size16x9" },
            { value: "720x1280", labelKey: "apiOption.size9x16" },
            { value: "1024x768", labelKey: "apiOption.sizeLandscape" },
            { value: "768x1024", labelKey: "apiOption.sizePortrait" },
        ],
    },
];

const generate = async (ctx: ApiCallContext, data: any): Promise<string> => {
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
            n: 1,
            response_format: "url",
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    const item = res?.data?.[0];
    if (item?.b64_image) {
        return await ctx.media.writeBase64(String(item.b64_image), "png");
    }
    if (item?.url) {
        return await downloadToTemp(item.url, "png", {
            signal: ctx.signal,
            maxBytes: 200 * 1024 * 1024,
        });
    }
    throw new ApiError("vendor", {
        detail: truncate(JSON.stringify(res)),
    });
};

/** 数字人接口不在 /v2 下，按同一主机拼接 /beta 路径。 */
const avatarVideoBase = (config: ApiConfig): string => {
    return apiBase(config).replace(/\/v\d+$/i, "");
};

const avatarVideoUrl = (config: ApiConfig): string => {
    return avatarVideoBase(config) + "/beta/video/generations/qianfan-video";
};

const avatarParams = (): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.promptOptional",
        type: "textarea",
        placeholder: t("apiParam.promptPlaceholder"),
    },
    {
        name: "mode",
        titleKey: "apiParam.mode",
        type: "select",
        defaultValue: "std",
        options: [
            { value: "std", labelKey: "apiOption.std" },
            { value: "pro", labelKey: "apiOption.pro" },
        ],
    },
];

const createAvatarTask = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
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
    // K-Avatar 只接受无前缀的纯 Base64，且图片只能是 jpg / jpeg / png。
    const imageDataUri = await ctx.media.imageToDataUri(video, {
        maxBytes: 9 * 1024 * 1024,
        maxEdge: 2048,
        forceJpeg: true,
    });
    const image = imageDataUri.slice(imageDataUri.indexOf(",") + 1);
    // 音频时长 2-60 秒、大小 ≤ 5MB。
    const sound = await ctx.media.prepareAudio(audio, {
        minSeconds: 2,
        maxSeconds: 59.5,
        maxBytes: 5 * 1024 * 1024,
    });
    const prompt = String(data?.prompt || "").trim();
    const res = await httpJson({
        method: "POST",
        url: avatarVideoUrl(ctx.config),
        headers: headers(ctx),
        data: {
            model: AVATAR_MODEL,
            type: "avatar",
            model_parameters: {
                image,
                sound_file: readBase64(sound),
                ...(prompt ? { prompt } : {}),
                mode: paramString(data, "mode", "std"),
            },
        },
        signal: ctx.signal,
        timeout: 300_000,
    });
    if (Number(res?.code) !== 0) {
        throw new ApiError("vendor", {
            vendorCode: res?.code,
            detail: res?.message || truncate(JSON.stringify(res)),
        });
    }
    const taskId = res?.data?.task_id;
    if (!taskId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(taskId);
};

const waitAvatarTask = async (
    ctx: ApiCallContext,
    taskId: string,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url: avatarVideoUrl(ctx.config),
                headers: headers(ctx),
                params: { task_id: taskId, model: AVATAR_MODEL },
                signal: ctx.signal,
                timeout: 60_000,
            });
            if (Number(res?.code) !== 0) {
                throw new ApiError("vendor", {
                    vendorCode: res?.code,
                    detail: res?.message || truncate(JSON.stringify(res)),
                });
            }
            const data = res?.data || {};
            const status = String(data?.task_status || "").toLowerCase();
            if (
                status === "failed" ||
                status === "cancelled" ||
                status === "canceled"
            ) {
                throw new ApiError("vendor", {
                    vendorCode: data?.task_status,
                    detail:
                        data?.task_status_msg ||
                        data?.message ||
                        truncate(JSON.stringify(res)),
                });
            }
            if (status !== "succeed") {
                return null;
            }
            const video = data?.task_result?.videos?.[0]?.url;
            if (!video) {
                throw new ApiError("vendor", {
                    detail: truncate(JSON.stringify(res)),
                });
            }
            return String(video);
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    return await downloadToTemp(url, "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const qianfan: ApiProviderDefinition = {
    id: "qianfan",
    titleKey: "apiProvider.qianfan.title",
    descriptionKey: "apiProvider.qianfan.desc",
    group: "cn",
    docsUrl: "https://cloud.baidu.com/doc/qianfan-api/index.html",
    accent: "#2932E1",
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
    ],
    capabilities: [
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params: avatarParams,
            run: async (ctx, data) => {
                const taskId = await createAvatarTask(ctx, data);
                return await waitAvatarTask(ctx, taskId);
            },
        },
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params,
            run: async (ctx, data) => await generate(ctx, data),
        },
    ],
};

export default qianfan;
