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

const BASE_URL = "https://api.d-id.com";
const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);
const ASSET_TTL = 24 * 3600 * 1000;

const headers = (ctx: ApiCallContext): Record<string, string> => {
    const key = requireSecret(ctx, "apiKey");
    const basic = Buffer.from(key + ":").toString("base64");
    return {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/json",
    };
};

const uploadImage = async (
    ctx: ApiCallContext,
    file: string,
): Promise<string> => {
    const hash = await ctx.media.sha256File(file);
    const kind = "image";
    const cached = await ctx.assets.get(ctx.serverId, "did", kind, hash);
    if (cached) {
        return cached;
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images",
        headers: headers(ctx),
        data: {
            source_url: await ctx.media.imageToDataUri(file, {
                maxBytes: 10 * 1024 * 1024,
                maxEdge: 2048,
            }),
        },
        signal: ctx.signal,
        timeout: 300_000,
    });
    const url = res?.url || res?.source_url;
    if (!url) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    await ctx.assets.set(
        ctx.serverId,
        "did",
        kind,
        hash,
        String(url),
        Date.now() + ASSET_TTL,
    );
    return String(url);
};

const uploadAudio = async (
    ctx: ApiCallContext,
    file: string,
): Promise<string> => {
    const hash = await ctx.media.sha256File(file);
    const kind = "audio";
    const cached = await ctx.assets.get(ctx.serverId, "did", kind, hash);
    if (cached) {
        return cached;
    }
    const dataUri = await ctx.media.fileToDataUri(file, "audio/mpeg");
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/audios",
        headers: headers(ctx),
        data: { audio_url: dataUri },
        signal: ctx.signal,
        timeout: 300_000,
    });
    const url = res?.url || res?.audio_url;
    if (!url) {
        // 部分账号没有 /audios 权限，退回直接把 data URI 交给 talks
        return dataUri;
    }
    await ctx.assets.set(
        ctx.serverId,
        "did",
        kind,
        hash,
        String(url),
        Date.now() + ASSET_TTL,
    );
    return String(url);
};

const params = (_config: ApiConfig): ApiParamDef[] => [
    {
        name: "resultFormat",
        titleKey: "apiParam.resultFormat",
        type: "select",
        defaultValue: "mp4",
        options: [
            { value: "mp4", labelKey: "apiOption.formatMp4" },
            { value: "webm", labelKey: "apiOption.formatWebm" },
            { value: "gif", labelKey: "apiOption.formatGif" },
        ],
    },
    {
        name: "stitch",
        titleKey: "apiParam.stitch",
        type: "switch",
        defaultValue: true,
    },
    {
        name: "background",
        titleKey: "apiParam.backgroundColor",
        type: "input",
        defaultValue: "",
        placeholder: "#00FF00",
    },
];

const createTalk = async (ctx: ApiCallContext, data: any): Promise<string> => {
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
        maxBytes: 6 * 1024 * 1024,
    });
    const sourceUrl = await uploadImage(ctx, image);
    const audioUrl = await uploadAudio(ctx, sound);
    const background = paramString(data, "background", "");
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/talks",
        headers: headers(ctx),
        data: {
            source_url: sourceUrl,
            script: {
                type: "audio",
                audio_url: audioUrl,
            },
            config: {
                stitch: paramBool(data, "stitch", true),
                result_format: paramString(data, "resultFormat", "mp4"),
                background:
                    background && /^#?[0-9a-f]{3,8}$/i.test(background)
                        ? background.startsWith("#")
                            ? background
                            : `#${background}`
                        : undefined,
            },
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

const waitTalk = async (
    ctx: ApiCallContext,
    talkId: string,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url: apiBase(ctx.config) + "/talks/" + encodeURIComponent(talkId),
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(res?.status || "").toLowerCase();
            if (status === "error" || status === "rejected") {
                throw new ApiError("vendor", {
                    detail:
                        res?.error?.description ||
                        res?.error?.message ||
                        truncate(JSON.stringify(res)),
                });
            }
            if (status !== "done") {
                return null;
            }
            return res?.result_url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    if (!url) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "result_url" }),
        });
    }
    return await downloadToTemp(url, "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const did: ApiProviderDefinition = {
    id: "did",
    titleKey: "apiProvider.did.title",
    descriptionKey: "apiProvider.did.desc",
    group: "global",
    docsUrl: "https://docs.d-id.com/",
    accent: "#0EA5E9",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.did.keyHelp",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: BASE_URL,
            helpKey: "apiField.baseUrlHelp",
        },
    ],
    capabilities: [
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params,
            run: async (ctx, data) => {
                const talkId = await createTalk(ctx, data);
                return await waitTalk(ctx, talkId);
            },
            test: async (ctx) => {
                const startedAt = Date.now();
                await httpJson({
                    method: "GET",
                    url: apiBase(ctx.config) + "/credits",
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

export default did;
