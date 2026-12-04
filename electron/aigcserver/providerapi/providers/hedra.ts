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
import { customBaseUrl, requireSecret } from "./common";

const BASE_URL = "https://api.hedra.com/v3";
const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);
const MODEL = "hedra-character-3";

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "keyId")}:${requireSecret(
        ctx,
        "secret",
    )}`,
    "Content-Type": "application/json",
});

const upload = async (
    ctx: ApiCallContext,
    file: string,
    mime: string,
): Promise<string> => {
    const form = await createForm();
    appendFile(form, "file", file, { contentType: mime });
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/files",
        headers: {
            Authorization: `Bearer ${requireSecret(
                ctx,
                "keyId",
            )}:${requireSecret(ctx, "secret")}`,
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    const url = res?.url || res?.data?.url;
    if (!url) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(url);
};

const params = (_config: ApiConfig): ApiParamDef[] => [
    {
        name: "resolution",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "720p",
        options: [
            { value: "480p", labelKey: "apiOption.res480" },
            { value: "720p", labelKey: "apiOption.res720" },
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
];

const createJob = async (ctx: ApiCallContext, data: any): Promise<string> => {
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
    // Hedra 的文件 URL 约 1 小时过期，所以每次任务重新上传，不缓存。
    const image = await ctx.media.firstFrame(video, { maxEdge: 2048 });
    const sound = await ctx.media.prepareAudio(audio, {
        maxSeconds: 300,
        maxBytes: 30 * 1024 * 1024,
    });
    const imageUrl = await upload(ctx, image, ctx.media.imageMime(image));
    const audioUrl = await upload(ctx, sound, ctx.media.audioMime(sound));
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/models/" + MODEL,
        headers: headers(ctx),
        data: {
            input: {
                prompt: String(data?.prompt || "A person speaking naturally"),
                start_image: { source: "url", url: imageUrl },
                audio: { source: "url", url: audioUrl },
                resolution: paramString(data, "resolution", "720p"),
                aspect_ratio: paramString(data, "aspectRatio", "16:9"),
            },
        },
        signal: ctx.signal,
        timeout: 180_000,
    });
    const jobId = res?.job_id || res?.id || res?.data?.job_id || res?.data?.id;
    if (!jobId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(jobId);
};

const waitJob = async (ctx: ApiCallContext, jobId: string): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url: apiBase(ctx.config) + "/jobs/" + encodeURIComponent(jobId),
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const data = res?.data || res;
            const status = String(
                data?.status || data?.state || "",
            ).toLowerCase();
            if (
                status === "failed" ||
                status === "error" ||
                status === "cancelled"
            ) {
                throw new ApiError("vendor", {
                    detail:
                        data?.error?.message || truncate(JSON.stringify(res)),
                });
            }
            if (
                status !== "completed" &&
                status !== "succeeded" &&
                status !== "success" &&
                status !== "done"
            ) {
                return null;
            }
            const outputs =
                data?.outputs || data?.output || data?.result?.outputs;
            const first = Array.isArray(outputs) ? outputs[0] : outputs;
            return first?.url || first?.video_url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    if (!url) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "output" }),
        });
    }
    return await downloadToTemp(url, "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const hedra: ApiProviderDefinition = {
    id: "hedra",
    titleKey: "apiProvider.hedra.title",
    descriptionKey: "apiProvider.hedra.desc",
    group: "global",
    docsUrl: "https://www.hedra.com/docs/api-reference/v3",
    accent: "#EC4899",
    fields: [
        {
            name: "keyId",
            titleKey: "apiField.keyId",
            type: "password",
            secret: true,
            required: true,
        },
        {
            name: "secret",
            titleKey: "apiField.secret",
            type: "password",
            secret: true,
            required: true,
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
                const jobId = await createJob(ctx, data);
                return await waitJob(ctx, jobId);
            },
        },
    ],
};

export default hedra;
