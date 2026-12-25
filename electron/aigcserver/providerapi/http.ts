import axios, { AxiosRequestConfig } from "axios";
import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { Files } from "../../mapi/file/main";
import { Log } from "../../mapi/log/main";
import { t } from "../../config/lang";
import {
    abortError,
    isAbortError,
    maskObject,
    sleep,
    truncate,
    urlHost,
} from "./util";

export type ApiErrorKind =
    | "auth"
    | "rateLimit"
    | "network"
    | "timeout"
    | "vendor"
    | "unsupported"
    | "aborted"
    | "fileTooLarge"
    | "config"
    | "unknown";

const errorKeyMap: Record<ApiErrorKind, string> = {
    auth: "apiError.auth",
    rateLimit: "apiError.rateLimit",
    network: "apiError.network",
    timeout: "apiError.timeout",
    vendor: "apiError.vendor",
    unsupported: "apiError.unsupported",
    aborted: "apiError.aborted",
    fileTooLarge: "apiError.fileTooLarge",
    config: "apiError.config",
    unknown: "apiError.unknown",
};

export class ApiError extends Error {
    kind: ApiErrorKind;
    status?: number;
    vendorCode?: string | number;
    detail?: string;

    constructor(
        kind: ApiErrorKind,
        option?: {
            message?: string;
            status?: number;
            vendorCode?: string | number;
            detail?: string;
        },
    ) {
        const base =
            option?.message || t(errorKeyMap[kind] || errorKeyMap.unknown);
        const detail = option?.detail ? truncate(option.detail, 260) : "";
        super(detail && !base.includes(detail) ? `${base}: ${detail}` : base);
        this.name = "ApiError";
        this.kind = kind;
        this.status = option?.status;
        this.vendorCode = option?.vendorCode;
        this.detail = option?.detail;
    }
}

export const fail = (
    kind: ApiErrorKind,
    detail?: string,
    option?: {
        status?: number;
        vendorCode?: string | number;
        message?: string;
    },
): ApiError => new ApiError(kind, { ...(option || {}), detail });

export const vendorMessage = (body: any): string => {
    if (!body) {
        return "";
    }
    if (typeof body === "string") {
        return truncate(body, 260);
    }
    const candidates = [
        body.error?.message,
        body.error?.msg,
        body.message,
        body.msg,
        body.reason,
        body.detail,
        body.base_resp?.status_msg,
        body.data?.message,
        body.data?.msg,
        body.response?.message,
        body.error,
    ];
    for (const candidate of candidates) {
        if (typeof candidate === "string" && candidate.trim()) {
            return truncate(candidate.trim(), 260);
        }
    }
    try {
        return truncate(JSON.stringify(body), 260);
    } catch (e) {
        return "";
    }
};

export const vendorCode = (body: any): string | number | undefined => {
    if (!body) {
        return undefined;
    }
    const candidates = [
        body.code,
        body.error?.code,
        body.base_resp?.status_code,
        body.data?.status,
    ];
    for (const candidate of candidates) {
        if (typeof candidate === "string" || typeof candidate === "number") {
            return candidate;
        }
    }
    return undefined;
};

export const errorFromStatus = (
    status: number,
    body: any,
    option?: { message?: string },
): ApiError => {
    let kind: ApiErrorKind = "vendor";
    if (status === 401 || status === 403) {
        kind = "auth";
    } else if (status === 429) {
        kind = "rateLimit";
    } else if (status >= 500) {
        kind = "vendor";
    } else if (status === 400 || status === 404 || status === 422) {
        kind = "vendor";
    }
    return new ApiError(kind, {
        status,
        vendorCode: vendorCode(body),
        detail: vendorMessage(body),
        message: option?.message,
    });
};

const networkError = (e: any): ApiError => {
    if (isAbortError(e)) {
        return new ApiError("aborted");
    }
    const code = String(e?.code || "");
    if (
        code === "ECONNABORTED" ||
        code === "ETIMEDOUT" ||
        /timeout/i.test(String(e?.message || ""))
    ) {
        return new ApiError("timeout", {
            detail: truncate(e?.message || "", 200),
        });
    }
    return new ApiError("network", {
        detail: truncate(e?.message || String(e), 200),
    });
};

export type HttpOption = {
    method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
    url: string;
    headers?: Record<string, string>;
    params?: Record<string, any>;
    data?: any;
    timeout?: number;
    signal?: AbortSignal;
    responseType?: "json" | "text" | "arraybuffer" | "stream";
    /** 是否直接返回原始响应（默认只返回 data） */
    raw?: boolean;
};

export const httpRequest = async <T = any>(option: HttpOption): Promise<T> => {
    const startedAt = Date.now();
    try {
        const config: AxiosRequestConfig = {
            method: option.method || "GET",
            url: option.url,
            headers: option.headers,
            params: option.params,
            data: option.data,
            timeout: option.timeout === undefined ? 120_000 : option.timeout,
            signal: option.signal as any,
            responseType: (option.responseType as any) || "json",
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            validateStatus: () => true,
        };
        const response = await axios.request<T>(config);
        if (response.status < 200 || response.status >= 300) {
            const body =
                option.responseType === "stream"
                    ? await readStreamText(response.data)
                    : response.data;
            Log.error("apiProvider.http.error", {
                url: option.url,
                host: urlHost(option.url),
                status: response.status,
                body: maskObject(body),
                duration: Date.now() - startedAt,
            });
            throw errorFromStatus(response.status, body);
        }
        return (option.raw ? response : response.data) as T;
    } catch (e: any) {
        if (e instanceof ApiError) {
            throw e;
        }
        Log.error("apiProvider.http.exception", {
            url: option.url,
            host: urlHost(option.url),
            error: truncate(e?.message || String(e), 300),
            duration: Date.now() - startedAt,
        });
        throw networkError(e);
    }
};

export const httpJson = async <T = any>(option: HttpOption): Promise<T> => {
    return await httpRequest<T>({ ...option, responseType: "json" });
};

export const httpLog = (event: string, data: any) => {
    Log.info(event, maskObject(data));
};

const readStreamText = async (stream: any): Promise<any> => {
    if (!stream) {
        return "";
    }
    if (typeof stream === "string" || Buffer.isBuffer(stream)) {
        return stream.toString();
    }
    try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of stream) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(buf);
            size += buf.length;
            if (size > 64 * 1024) {
                break;
            }
        }
        const text = Buffer.concat(chunks).toString("utf8");
        try {
            return JSON.parse(text);
        } catch (e) {
            return text;
        }
    } catch (e) {
        return "";
    }
};

export type DownloadOption = {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    /** 最大字节数，超过则中止并删除半成品 */
    maxBytes?: number;
    timeout?: number;
    ext?: string;
};

/**
 * 下载远端结果到本地临时目录。
 *
 * 注意：默认不带任何鉴权头。厂商返回的 OSS / CDN 预签名 URL 不能附带
 * Authorization，否则会被对象存储拒绝，也会把密钥发给第三方域名。
 */
export const downloadToTemp = async (
    url: string,
    ext: string = "bin",
    option?: DownloadOption,
): Promise<string> => {
    option = option || {};
    const filePath = await Files.temp(option.ext || ext, "api-download");
    let received = 0;
    let response: any = null;
    try {
        response = await axios.request({
            method: "GET",
            url,
            responseType: "stream",
            headers: option.headers,
            signal: option.signal as any,
            timeout: option.timeout === undefined ? 0 : option.timeout,
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
            validateStatus: () => true,
        });
        if (response.status < 200 || response.status >= 300) {
            const body = await readStreamText(response.data);
            throw errorFromStatus(response.status, body, {
                message: t("apiError.download"),
            });
        }
        const meter = new Transform({
            transform(chunk, encoding, callback) {
                received += chunk.length;
                if (option?.maxBytes && received > option.maxBytes) {
                    callback(new ApiError("fileTooLarge"));
                    return;
                }
                callback(null, chunk);
            },
        });
        await pipeline(
            response.data,
            meter,
            fs.createWriteStream(filePath),
            option.signal ? { signal: option.signal as any } : ({} as any),
        );
        Log.info("apiProvider.download", {
            host: urlHost(url),
            bytes: received,
            file: filePath,
        });
        return filePath;
    } catch (e: any) {
        try {
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        } catch (cleanupError) {
            // ignore
        }
        if (e instanceof ApiError) {
            throw e;
        }
        Log.error("apiProvider.download.error", {
            host: urlHost(url),
            bytes: received,
            error: truncate(e?.message || String(e), 300),
        });
        throw networkError(e);
    }
};

export type PollOption = {
    interval?: number;
    timeout?: number;
    signal?: AbortSignal;
    onTick?: (index: number) => void;
};

/**
 * 轮询直到 fn 返回非 null/undefined。fn 返回 null 表示继续等待。
 */
export const poll = async <T>(
    fn: () => Promise<T | null | undefined>,
    option?: PollOption,
): Promise<T> => {
    option = option || {};
    const interval = option.interval === undefined ? 3000 : option.interval;
    const timeout = option.timeout === undefined ? 30 * 60_000 : option.timeout;
    const startedAt = Date.now();
    let index = 0;
    while (true) {
        if (option.signal?.aborted) {
            throw abortError();
        }
        if (Date.now() - startedAt > timeout) {
            throw new ApiError("timeout");
        }
        index++;
        if (option.onTick) {
            option.onTick(index);
        }
        const value = await fn();
        if (value !== null && value !== undefined) {
            return value;
        }
        await sleep(interval, option.signal);
    }
};

export const createForm = async (): Promise<any> => {
    const FormData = (await import("form-data")).default;
    return new FormData();
};

export const appendFile = (
    form: any,
    name: string,
    filePath: string,
    option?: { filename?: string; contentType?: string },
) => {
    form.append(name, fs.createReadStream(filePath), {
        filename: option?.filename || filePath.split(/[/\\]/).pop(),
        contentType: option?.contentType,
        knownLength: fs.statSync(filePath).size,
    });
};

export const formHeaders = (form: any): Record<string, string> => {
    return form.getHeaders();
};
