import { t } from "../../../config/lang";
import { ApiError } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { sleep } from "../util";

const delayOf = (ctx: ApiCallContext, data: any): number => {
    const fromParam = Number(data?.param?.delay);
    const fromConfig = Number(ctx.config.delay);
    const value = Number.isFinite(fromParam)
        ? fromParam
        : Number.isFinite(fromConfig)
          ? fromConfig
          : 1500;
    return Math.max(0, Math.min(value, 600_000));
};

const before = async (ctx: ApiCallContext, data: any) => {
    await sleep(delayOf(ctx, data), ctx.signal);
    if (ctx.config.fail || data?.param?.fail) {
        throw new ApiError("vendor", {
            message: t("apiMock.failMessage"),
        });
    }
};

const audio = async (ctx: ApiCallContext, seconds: number = 2) => {
    const file = await ctx.media.tempFile("mp3", "api-mock");
    await ctx.media.runFfmpeg([
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=440:duration=${seconds}`,
        "-c:a",
        "libmp3lame",
        "-b:a",
        "64k",
        file,
    ]);
    return file;
};

const image = async (ctx: ApiCallContext) => {
    const file = await ctx.media.tempFile("jpg", "api-mock");
    await ctx.media.runFfmpeg([
        "-f",
        "lavfi",
        "-i",
        "color=c=#4f46e5:s=640x360",
        "-frames:v",
        "1",
        file,
    ]);
    return file;
};

const video = async (ctx: ApiCallContext) => {
    const file = await ctx.media.tempFile("mp4", "api-mock");
    await ctx.media.runFfmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=640x360:rate=24",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=2",
        "-t",
        "2",
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        "-shortest",
        file,
    ]);
    return file;
};

const promptParam = (): ApiParamDef => ({
    name: "prompt",
    titleKey: "apiParam.prompt",
    type: "textarea",
    placeholder: t("apiParam.promptPlaceholder"),
});

const params = (_config: ApiConfig): ApiParamDef[] => [
    promptParam(),
    {
        name: "delay",
        titleKey: "apiMock.delay",
        type: "inputNumber",
        defaultValue: 1500,
        min: 0,
        max: 600000,
        step: 100,
        tips: t("apiMock.delayHelp"),
    },
    {
        name: "fail",
        titleKey: "apiMock.fail",
        type: "switch",
        defaultValue: false,
    },
];

const voiceParams = (): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "input",
        defaultValue: "mock-voice",
    },
    {
        name: "speed",
        titleKey: "apiParam.speed",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.5,
        max: 2,
        step: 0.1,
    },
    {
        name: "delay",
        titleKey: "apiMock.delay",
        type: "inputNumber",
        defaultValue: 1500,
        min: 0,
        max: 600000,
        step: 100,
    },
    {
        name: "fail",
        titleKey: "apiMock.fail",
        type: "switch",
        defaultValue: false,
    },
];

const mock: ApiProviderDefinition = {
    id: "mock",
    titleKey: "apiProvider.mock.title",
    descriptionKey: "apiProvider.mock.desc",
    group: "dev",
    docsUrl: "",
    accent: "#6B7280",
    devOnly: true,
    fields: [
        {
            name: "delay",
            titleKey: "apiMock.delay",
            type: "inputNumber",
            defaultValue: 1500,
            helpKey: "apiMock.delayHelp",
        },
        {
            name: "fail",
            titleKey: "apiMock.fail",
            type: "switch",
            defaultValue: false,
        },
    ],
    capabilities: [
        {
            function: "soundTts",
            titleKey: "apiCapability.soundTts",
            params: voiceParams,
            run: async (ctx, data) => {
                await before(ctx, data);
                return await audio(ctx, 2);
            },
            test: async (ctx) => {
                const startedAt = Date.now();
                const sampleUrl = await audio(ctx, 2);
                return {
                    ok: true,
                    verified: true,
                    message: t("apiProvider.testSuccess"),
                    latency: Date.now() - startedAt,
                    sampleUrl,
                };
            },
            voices: async () => [
                { value: "mock-voice", label: "Mock Voice" },
                { value: "mock-voice-2", label: "Mock Voice 2" },
            ],
        },
        {
            function: "soundClone",
            titleKey: "apiCapability.soundClone",
            params: voiceParams,
            run: async (ctx, data) => {
                await before(ctx, data);
                const promptAudio = String(data?.promptAudio || "");
                if (promptAudio) {
                    return await ctx.media.copyToTemp(promptAudio, "mp3");
                }
                return await audio(ctx, 2);
            },
        },
        {
            function: "videoGen",
            titleKey: "apiCapability.videoGen",
            params,
            run: async (ctx, data) => {
                await before(ctx, data);
                const source = String(data?.video || "");
                if (source) {
                    return await ctx.media.copyToTemp(source, "mp4");
                }
                return await video(ctx);
            },
        },
        {
            function: "textToVideo",
            titleKey: "apiCapability.textToVideo",
            params,
            run: async (ctx, data) => {
                await before(ctx, data);
                return await video(ctx);
            },
        },
        {
            function: "imageToVideo",
            titleKey: "apiCapability.imageToVideo",
            params,
            run: async (ctx, data) => {
                await before(ctx, data);
                return await video(ctx);
            },
        },
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params,
            run: async (ctx, data) => {
                await before(ctx, data);
                return await image(ctx);
            },
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params,
            run: async (ctx, data) => {
                await before(ctx, data);
                return await image(ctx);
            },
        },
    ],
};

export default mock;
