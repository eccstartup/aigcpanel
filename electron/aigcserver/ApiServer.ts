import fs from "node:fs";
import {
    SendType,
    ServerFunctionDataType,
    ServerInfo,
} from "../mapi/server/type";
import { Log } from "../mapi/log/main";
import { t } from "../config/lang";
import {
    buildFunctions,
    getProviderDefinition,
    resolveCapabilities,
    resolveConfig,
} from "./providerapi/registry";
import type {
    ApiCallContext,
    ApiCapabilityFunction,
    ApiConfig,
    ApiProviderDefinition,
} from "./providerapi/types";
import { Secrets } from "./providerapi/secrets";
import { Assets } from "./providerapi/assets";
import { Media } from "./providerapi/media";
import { ApiError } from "./providerapi/http";
import {
    isAbortError,
    maskObject,
    randomId,
    truncate,
} from "./providerapi/util";

/**
 * 云厂商 API 模型（type=api）的 ServerContext。
 *
 * 不做本地进程管理：每次调用读取记录上的 apiConfig，从加密存储取密钥，
 * 交给 providerapi/providers/* 的对应能力执行，结果统一下载为本地文件。
 *
 * 能力方法（soundTts / soundClone / videoGen / ...）在构造时全部挂上，
 * 由 invoke 校验当前厂商是否声明了该能力，因此编辑配置后无需重建模块。
 */

const CAPABILITY_METHODS: ApiCapabilityFunction[] = [
    "soundTts",
    "soundClone",
    "videoGen",
    "textToVideo",
    "imageToVideo",
    "textToImage",
    "imageToImage",
    "asr",
];

export const ApiServer = function (serverInfo: ServerInfo) {
    const me = this;
    this.ServerApi = null;
    this.ServerInfo = serverInfo as ServerInfo;
    this.tasks = new Map<string, AbortController>();

    /**
     * 记录上的非敏感配置。serverStore 序列化时把记录的所有字段塞进 config，
     * 其中 apiConfig 是接入云厂商时写入的那一份。
     */
    const apiConfigOf = (): ApiConfig => {
        const info: any = me.ServerInfo || serverInfo || {};
        const config: any = info.config || {};
        const apiConfig: any = config.apiConfig || {};
        const provider = apiConfig.provider || config.provider || "";
        return { ...apiConfig, provider };
    };

    /** 稳定标识：与渲染层 serverInfor.localPath 一致，用于关联密钥/资产 */
    const serverIdOf = (): string => {
        const info: any = me.ServerInfo || serverInfo || {};
        return String(info.localPath || apiConfigOf().key || "");
    };

    const providerOf = (config: ApiConfig): ApiProviderDefinition | null => {
        return getProviderDefinition(String(config.provider || ""));
    };

    const abortAll = () => {
        for (const controller of me.tasks.values()) {
            try {
                controller.abort();
            } catch (e) {
                // ignore
            }
        }
        me.tasks.clear();
    };

    const friendlyError = (error: any): string => {
        if (error instanceof ApiError) {
            return error.message;
        }
        if (isAbortError(error)) {
            return t("apiError.aborted");
        }
        return truncate(error?.message || String(error), 500);
    };

    this.send = function (type: SendType, data: any) {
        if (!this.ServerApi) {
            return;
        }
        this.ServerApi.event.sendChannel(this.ServerInfo.eventChannelName, {
            type,
            data,
        });
    };

    this.url = function () {
        return "";
    };

    this.init = async function () {};

    this.config = async function () {
        const config = apiConfigOf();
        const provider = providerOf(config);
        return {
            code: 0,
            msg: "ok",
            data: {
                httpUrl: null,
                content: "",
                functions: provider
                    ? buildFunctions(provider, resolveConfig(provider, config))
                    : {},
            },
        };
    };

    this.start = async function () {
        this.send("starting", this.ServerInfo);
        this.send("success", this.ServerInfo);
    };

    this.ping = async function (): Promise<boolean> {
        return true;
    };

    this.stop = async function () {
        this.send("stopping", this.ServerInfo);
        abortAll();
        this.send("stopped", this.ServerInfo);
    };

    this.cancel = async function () {
        abortAll();
    };

    /**
     * 只中止 taskId 对应的调用：任务调度器取消排队任务时，不能影响
     * 同一个模型上正在执行的其它任务（与 RemoteServer 语义一致）。
     */
    this.cancelTask = async function (taskId: string): Promise<boolean> {
        const controller = me.tasks.get(String(taskId || ""));
        if (!controller) {
            return false;
        }
        controller.abort();
        return true;
    };

    this.invoke = async function (
        fn: ApiCapabilityFunction,
        data: ServerFunctionDataType,
    ) {
        const config = apiConfigOf();
        const provider = providerOf(config);
        if (!provider) {
            throw t("apiError.providerNotFound", {
                provider: config.provider || "-",
            });
        }
        const capability = resolveCapabilities(provider, config).find(
            (item) => item.function === fn,
        );
        if (!capability) {
            throw t("apiError.capabilityNotSupported", {
                provider: t(provider.titleKey),
                capability: fn,
            });
        }

        const serverId = serverIdOf();
        const taskId = String(data?.id || randomId());
        const startedAt = Date.now();
        const controller = new AbortController();
        const previous = me.tasks.get(taskId);
        if (previous) {
            // 同一个任务重试时，旧请求已经无意义，先中止再覆盖。
            try {
                previous.abort();
            } catch (e) {
                // ignore
            }
        }
        me.tasks.set(taskId, controller);

        const secrets = await Secrets.get(serverId);
        const ctx: ApiCallContext = {
            serverId,
            taskId,
            providerId: provider.id,
            signal: controller.signal,
            config: resolveConfig(provider, config),
            secrets,
            media: Media,
            assets: Assets,
            log: (event: string, payload?: any) => {
                Log.info(
                    event,
                    maskObject({
                        provider: provider.id,
                        fn,
                        taskId,
                        ...(payload && typeof payload === "object"
                            ? payload
                            : { detail: payload }),
                    }),
                );
            },
        };

        try {
            const output = await capability.run(ctx, data || ({} as any));
            let resultData: any;
            if (
                output &&
                typeof output === "object" &&
                Array.isArray((output as any).records)
            ) {
                resultData = { records: (output as any).records };
            } else {
                const url = String(output || "");
                if (!url) {
                    throw new ApiError("unknown", {
                        message: t("apiError.emptyResult", { label: fn }),
                    });
                }
                if (!fs.existsSync(url)) {
                    throw new ApiError("unknown", {
                        message: t("apiError.resultMissing", { path: url }),
                    });
                }
                resultData = { url };
            }
            const duration = Date.now() - startedAt;
            Log.info("apiServer.call.done", {
                provider: provider.id,
                fn,
                taskId,
                serverId,
                duration,
            });
            return {
                code: 0,
                msg: "ok",
                data: {
                    type: "success",
                    start: startedAt,
                    end: Date.now(),
                    data: resultData,
                },
            };
        } catch (e: any) {
            const message = friendlyError(e);
            Log.error("apiServer.call.error", {
                provider: provider.id,
                fn,
                taskId,
                serverId,
                duration: Date.now() - startedAt,
                kind: e instanceof ApiError ? e.kind : "",
                status: e instanceof ApiError ? e.status : undefined,
                error: message,
                detail:
                    e instanceof ApiError && e.detail
                        ? truncate(e.detail, 600)
                        : "",
            });
            // 抛字符串可以让 server:callFunction 的 mapError 原样返回友好消息，
            // 不会把堆栈带进任务失败提示；完整错误已写入主进程日志。
            throw message;
        } finally {
            if (me.tasks.get(taskId) === controller) {
                me.tasks.delete(taskId);
            }
        }
    };

    for (const fn of CAPABILITY_METHODS) {
        this[fn] = (data: ServerFunctionDataType) => me.invoke(fn, data);
    }
};
