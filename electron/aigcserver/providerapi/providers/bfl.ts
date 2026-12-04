import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { aspectRatioSize, paramString, truncate } from "../util";
import { customBaseUrl, ensureUrl, pickImageInput, requireSecret } from "./common";

const BASE_URL = "https://api.bfl.ai/v1";
const DEFAULT_IMAGE_MODEL = "flux-2-pro";
const DEFAULT_EDIT_MODEL = "flux-kontext-pro";

const apiBase = (config: ApiConfig): string => {
    let base = customBaseUrl(config, BASE_URL);
    if (!/\/v\d+$/i.test(base)) {
        base += "/v1";
    }
    return base;
};

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    "x-key": requireSecret(ctx, "apiKey"),
    "Content-Type": "application/json",
});

const ratioOptions = [
    { value: "1:1", labelKey: "apiOption.ratio11" },
    { value: "16:9", labelKey: "apiOption.ratio169" },
    { value: "9:16", labelKey: "apiOption.ratio916" },
    { value: "4:3", labelKey: "apiOption.ratio43" },
    { value: "3:4", labelKey: "apiOption.ratio34" },
];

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
        name: "aspectRatio",
        titleKey: "apiParam.aspectRatio",
        type: "select",
        defaultValue: "1:1",
        options: ratioOptions,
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
        defaultValue: config.editModel || DEFAULT_EDIT_MODEL,
    },
    {
        name: "aspectRatio",
        titleKey: "apiParam.aspectRatio",
        type: "select",
        defaultValue: "1:1",
        options: ratioOptions,
    },
];

const requestImage = async (
    ctx: ApiCallContext,
    model: string,
    body: any,
): Promise<string> => {
    const submitted = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/" + model,
        headers: headers(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 180_000,
    });
    const pollingUrl = submitted?.polling_url;
    if (!pollingUrl) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(submitted)),
        });
    }
    const sample = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url: String(pollingUrl),
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(res?.status || "");
            if (
                [
                    "Error",
                    "Request Moderated",
                    "Content Moderated",
                    "Task not found",
                ].includes(status)
            ) {
                throw new ApiError("vendor", {
                    detail:
                        res?.error ||
                        res?.result?.error ||
                        truncate(JSON.stringify(res)),
                });
            }
            if (status !== "Ready") {
                return null;
            }
            return res?.result?.sample || null;
        },
        { interval: 2000, timeout: 10 * 60_000, signal: ctx.signal },
    );
    return await downloadToTemp(ensureUrl(sample, "image"), "png", {
        signal: ctx.signal,
        maxBytes: 200 * 1024 * 1024,
    });
};

const generate = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const model = paramString(
        data,
        "model",
        ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
    );
    const size = aspectRatioSize(
        paramString(data, "aspectRatio", "1:1"),
        1024,
    );
    const body: any = {
        prompt,
        width: size.width,
        height: size.height,
        output_format: "png",
        safety_tolerance: 2,
    };
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        body.seed = Math.round(seed);
    }
    return await requestImage(ctx, model.replace(/^\/+/, ""), body);
};

const edit = async (
    ctx: ApiCallContext,
    data: any,
    image: string,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const body: any = {
        prompt,
        input_image: ctx.media.fileToDataUri(image, ctx.media.imageMime(image)).replace(
            /^data:[^;]+;base64,/,
            "",
        ),
        aspect_ratio: paramString(data, "aspectRatio", "1:1"),
        output_format: "png",
        safety_tolerance: 2,
    };
    const model = paramString(
        data,
        "model",
        ctx.config.editModel || DEFAULT_EDIT_MODEL,
    );
    return await requestImage(ctx, model.replace(/^\/+/, ""), body);
};

const bfl: ApiProviderDefinition = {
    id: "bfl",
    titleKey: "apiProvider.bfl.title",
    descriptionKey: "apiProvider.bfl.desc",
    group: "global",
    docsUrl: "https://docs.bfl.ai/",
    accent: "#111827",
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
            name: "editModel",
            titleKey: "apiField.defaultImageEditModel",
            type: "input",
            defaultValue: DEFAULT_EDIT_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params: imageParams,
            run: async (ctx, data) => await generate(ctx, data),
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params: editParams,
            run: async (ctx, data) => {
                const image = await pickImageInput(
                    ctx,
                    data?.images || data?.image,
                );
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                return await edit(ctx, data, image);
            },
        },
    ],
};

export default bfl;
