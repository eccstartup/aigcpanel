import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramBool, paramString, truncate } from "../util";
import { customBaseUrl, requireSecret } from "./common";

const BASE_URL = "https://api.vidu.cn";
const DEFAULT_MODEL = "vidu-s2";
const CREATE_URL = "/ent/s_avatar/offline";
const TASK_URL = "/ent/v2/tasks";

const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);

const headers = (ctx: ApiCallContext): Record<string, string> => {
    const key = requireSecret(ctx, "apiKey").replace(/^Token\s+/i, "");
    return {
        Authorization: `Token ${key}`,
        "Content-Type": "application/json",
    };
};

const params = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.avatarModel || DEFAULT_MODEL,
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
        name: "watermark",
        titleKey: "apiParam.watermark",
        type: "switch",
        defaultValue: false,
    },
];

const createTask = async (ctx: ApiCallContext, data: any): Promise<string> => {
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
    // Vidu 的 base64 需要带 MIME 前缀，imageToDataUri / fileToDataUri 已带上。
    const image = await ctx.media.imageToDataUri(video, {
        maxBytes: 10 * 1024 * 1024,
        maxEdge: 2048,
    });
    const sound = await ctx.media.prepareAudio(audio, {
        minSeconds: 2,
        maxSeconds: 300,
        maxBytes: 20 * 1024 * 1024,
    });
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + CREATE_URL,
        headers: headers(ctx),
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.avatarModel || DEFAULT_MODEL,
            ),
            image,
            audio: ctx.media.fileToDataUri(sound, "audio/mpeg"),
            resolution: paramString(data, "resolution", "720p"),
            watermark: paramBool(data, "watermark", false),
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    const taskId = res?.task_id;
    if (!taskId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(taskId);
};

const waitTask = async (
    ctx: ApiCallContext,
    taskId: string,
    watermark: boolean,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url:
                    apiBase(ctx.config) +
                    TASK_URL +
                    "/" +
                    encodeURIComponent(taskId) +
                    "/creations",
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const state = String(res?.state || "").toLowerCase();
            if (state === "failed") {
                throw new ApiError("vendor", {
                    vendorCode: res?.err_code,
                    detail:
                        res?.err_msg ||
                        res?.err_code ||
                        truncate(JSON.stringify(res)),
                });
            }
            if (state !== "success") {
                return null;
            }
            const item = Array.isArray(res?.creations)
                ? res.creations[0]
                : null;
            const video = watermark
                ? item?.watermarked_url || item?.url
                : item?.url || item?.watermarked_url;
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

const vidu: ApiProviderDefinition = {
    id: "vidu",
    titleKey: "apiProvider.vidu.title",
    descriptionKey: "apiProvider.vidu.desc",
    group: "cn",
    docsUrl:
        "https://platform.vidu.cn/vidu-stream/doc/s2-avatar/async/parameters",
    accent: "#5B5BF7",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.vidu.keyHelp",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: BASE_URL,
            helpKey: "apiField.baseUrlHelp",
        },
        {
            name: "avatarModel",
            titleKey: "apiField.defaultAvatarModel",
            type: "input",
            defaultValue: DEFAULT_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params,
            run: async (ctx, data) => {
                const taskId = await createTask(ctx, data);
                return await waitTask(
                    ctx,
                    taskId,
                    paramBool(data, "watermark", false),
                );
            },
        },
    ],
};

export default vidu;
