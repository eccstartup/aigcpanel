import { t } from "../../../config/lang";
import {
    ApiError,
    appendFile,
    createForm,
    downloadToTemp,
    formHeaders,
    httpJson,
    poll,
} from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramString, truncate } from "../util";
import { requireSecret } from "./common";

const BASE_URL = "https://api.heygen.com";

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    "x-api-key": requireSecret(ctx, "apiKey"),
    "Content-Type": "application/json",
});

const uploadAsset = async (
    ctx: ApiCallContext,
    file: string,
    kind: string,
    mime: string,
): Promise<string> => {
    const hash = await ctx.media.sha256File(file);
    const cached = await ctx.assets.get(ctx.serverId, "heygen", kind, hash);
    if (cached) {
        return cached;
    }
    const form = await createForm();
    appendFile(form, "file", file, { contentType: mime });
    const res = await httpJson({
        method: "POST",
        url: BASE_URL + "/v3/assets",
        headers: {
            "x-api-key": requireSecret(ctx, "apiKey"),
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    const assetId =
        res?.data?.asset_id || res?.asset_id || res?.data?.id || res?.id;
    if (!assetId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    await ctx.assets.set(ctx.serverId, "heygen", kind, hash, String(assetId));
    return String(assetId);
};

const params = (_config: ApiConfig): ApiParamDef[] => [
    {
        name: "resolution",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "1080p",
        options: [
            { value: "720p", labelKey: "apiOption.res720" },
            { value: "1080p", labelKey: "apiOption.res1080" },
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
        name: "background",
        titleKey: "apiParam.background",
        type: "select",
        defaultValue: "transparent",
        options: [
            {
                value: "transparent",
                labelKey: "apiOption.backgroundTransparent",
            },
            { value: "color", labelKey: "apiOption.backgroundColor" },
        ],
    },
];

const createVideo = async (ctx: ApiCallContext, data: any): Promise<string> => {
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
    const image = await ctx.media.firstFrame(video, { maxEdge: 2048 });
    const sound = await ctx.media.prepareAudio(audio, {
        maxSeconds: 300,
        maxBytes: 30 * 1024 * 1024,
    });
    const imageAsset = await uploadAsset(
        ctx,
        image,
        "image",
        ctx.media.imageMime(image),
    );
    const audioAsset = await uploadAsset(
        ctx,
        sound,
        "audio",
        ctx.media.audioMime(sound),
    );
    const res = await httpJson({
        method: "POST",
        url: BASE_URL + "/v3/videos",
        headers: headers(ctx),
        data: {
            type: "image",
            image: {
                type: "asset_id",
                asset_id: imageAsset,
            },
            audio_asset_id: audioAsset,
            resolution: paramString(data, "resolution", "1080p"),
            aspect_ratio: paramString(data, "aspectRatio", "16:9"),
            background:
                paramString(data, "background", "transparent") === "transparent"
                    ? { type: "transparent" }
                    : undefined,
        },
        signal: ctx.signal,
        timeout: 180_000,
    });
    const videoId = res?.data?.video_id || res?.video_id || res?.data?.id;
    if (!videoId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(videoId);
};

const waitVideo = async (
    ctx: ApiCallContext,
    videoId: string,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url: BASE_URL + "/v3/videos/" + encodeURIComponent(videoId),
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const data = res?.data || res;
            const status = String(data?.status || "").toLowerCase();
            if (status === "failed" || status === "error") {
                throw new ApiError("vendor", {
                    detail:
                        data?.error?.message ||
                        data?.failure_reason ||
                        truncate(JSON.stringify(res)),
                });
            }
            if (status !== "completed" && status !== "success") {
                return null;
            }
            return data?.video_url || data?.url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    if (!url) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "video_url" }),
        });
    }
    return await downloadToTemp(url, "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const heygen: ApiProviderDefinition = {
    id: "heygen",
    titleKey: "apiProvider.heygen.title",
    descriptionKey: "apiProvider.heygen.desc",
    group: "global",
    docsUrl: "https://docs.heygen.com/",
    accent: "#7C3AED",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.heygen.keyHelp",
        },
    ],
    capabilities: [
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params,
            run: async (ctx, data) => {
                const videoId = await createVideo(ctx, data);
                return await waitVideo(ctx, videoId);
            },
            test: async (ctx) => {
                const startedAt = Date.now();
                await httpJson({
                    method: "GET",
                    url: BASE_URL + "/v2/user/me",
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
    ],
};

export default heygen;
