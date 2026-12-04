import { t } from "../../../config/lang";
import {
    ApiError,
    appendFile,
    createForm,
    formHeaders,
    httpRequest,
} from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramNumber, paramString, truncate } from "../util";
import { customBaseUrl, pickImageInput, requireSecret } from "./common";

const BASE_URL = "https://api.stability.ai";
const DEFAULT_MODEL = "core";

const apiBase = (config: ApiConfig): string => {
    let base = customBaseUrl(config, BASE_URL);
    if (!/\/v\d+beta$/i.test(base) && !/\/v\d+$/i.test(base)) {
        base += "/v2beta";
    }
    return base;
};

const modelPath = (model: string): string => {
    const value = String(model || DEFAULT_MODEL).trim();
    const allowed = ["core", "sd3", "ultra"];
    return allowed.includes(value) ? value : DEFAULT_MODEL;
};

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
        type: "select",
        defaultValue: config.imageModel || DEFAULT_MODEL,
        options: [
            { value: "core", label: "Stable Image Core" },
            { value: "sd3", label: "Stable Diffusion 3.5" },
            { value: "ultra", label: "Stable Image Ultra" },
        ],
    },
    {
        name: "aspectRatio",
        titleKey: "apiParam.aspectRatio",
        type: "select",
        defaultValue: "1:1",
        options: [
            { value: "1:1", labelKey: "apiOption.ratio11" },
            { value: "16:9", labelKey: "apiOption.ratio169" },
            { value: "9:16", labelKey: "apiOption.ratio916" },
            { value: "4:3", labelKey: "apiOption.ratio43" },
            { value: "3:4", labelKey: "apiOption.ratio34" },
        ],
    },
    {
        name: "negativePrompt",
        titleKey: "apiParam.negativePrompt",
        type: "input",
        placeholder: t("apiParam.negativePromptPlaceholder"),
    },
    {
        name: "seed",
        titleKey: "apiParam.seed",
        type: "inputNumber",
        min: 0,
        max: 4294967294,
        opt: ["seed"],
    },
];

const strengthParam: ApiParamDef = {
    name: "strength",
    titleKey: "apiParam.strength",
    type: "slider",
    defaultValue: 0.65,
    min: 0,
    max: 1,
    step: 0.05,
};

const editParams = (config: ApiConfig): ApiParamDef[] => [
    ...params(config),
    strengthParam,
];

const generate = async (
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
    const model = modelPath(
        paramString(data, "model", ctx.config.imageModel || DEFAULT_MODEL),
    );
    const form = await createForm();
    form.append("prompt", prompt);
    form.append(
        "aspect_ratio",
        paramString(data, "aspectRatio", "1:1"),
    );
    form.append("output_format", "png");
    const negativePrompt = paramString(data, "negativePrompt", "").trim();
    if (negativePrompt) {
        form.append("negative_prompt", negativePrompt);
    }
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        form.append("seed", String(Math.round(seed)));
    }
    if (image) {
        form.append("mode", "image-to-image");
        form.append(
            "strength",
            String(paramNumber(data, "strength", 0.65, 0, 1)),
        );
        appendFile(form, "image", image, {
            contentType: ctx.media.imageMime(image),
        });
    }
    const buffer = await httpRequest<Buffer>({
        method: "POST",
        url:
            apiBase(ctx.config) +
            "/stable-image/generate/" +
            (image ? "sd3" : model),
        headers: {
            Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
            Accept: "image/*",
            ...formHeaders(form),
        },
        data: form,
        responseType: "arraybuffer",
        signal: ctx.signal,
        timeout: 600_000,
    });
    const body = Buffer.from(buffer as any);
    if (!body.length) {
        throw new ApiError("vendor", {
            detail: truncate(body.toString("utf8")),
        });
    }
    return await ctx.media.writeBuffer(body, "png");
};

const stability: ApiProviderDefinition = {
    id: "stability",
    titleKey: "apiProvider.stability.title",
    descriptionKey: "apiProvider.stability.desc",
    group: "global",
    docsUrl: "https://platform.stability.ai/docs/api-reference",
    accent: "#7C3AED",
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
            defaultValue: DEFAULT_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params,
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
                return await generate(ctx, data, image);
            },
        },
    ],
};

export default stability;
