import fs from "node:fs";
import path from "node:path";
import { AppEnv, waitAppEnvReady } from "../../mapi/env";
import { Log } from "../../mapi/log/main";
import { maskObject } from "./util";

/**
 * 厂商侧资源缓存：克隆音色 voice_id、上传后的 asset_id、D-ID 的临时 URL 等。
 * 只保存非敏感引用，按 serverId 隔离；删除模型记录时一起清理。
 */

type AssetRecord = {
    value: string;
    expiresAt?: number;
    updatedAt: number;
};

type AssetFile = {
    v: 1;
    items: Record<string, AssetRecord>;
};

const VERSION = 1;

let cache: AssetFile | null = null;
let writeChain: Promise<void> = Promise.resolve();

const filePath = async (): Promise<string> => {
    await waitAppEnvReady();
    return path.join(AppEnv.userData as string, "api-assets.json");
};

const load = async (): Promise<AssetFile> => {
    if (cache) {
        return cache;
    }
    const file = await filePath();
    try {
        if (fs.existsSync(file)) {
            const data = JSON.parse(fs.readFileSync(file, "utf8"));
            if (data && data.v === VERSION && data.items) {
                cache = data;
                return cache as AssetFile;
            }
        }
    } catch (e) {
        Log.error("apiProvider.assets.load", String(e));
    }
    cache = { v: VERSION, items: {} };
    return cache;
};

const save = async () => {
    const data = await load();
    const file = await filePath();
    const temp = `${file}.tmp`;
    writeChain = writeChain.then(async () => {
        try {
            fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
            fs.renameSync(temp, file);
            try {
                fs.chmodSync(file, 0o600);
            } catch (e) {
                // ignore
            }
        } catch (e) {
            Log.error("apiProvider.assets.save", String(e));
        }
    });
    await writeChain;
};

const keyOf = (
    serverId: string,
    provider: string,
    kind: string,
    hash: string,
): string => {
    return [serverId, provider, kind, hash].join(":");
};

const get = async (
    serverId: string,
    provider: string,
    kind: string,
    hash: string,
): Promise<string | null> => {
    const data = await load();
    const key = keyOf(serverId, provider, kind, hash);
    const item = data.items[key];
    if (!item) {
        return null;
    }
    if (item.expiresAt && item.expiresAt <= Date.now()) {
        delete data.items[key];
        await save();
        return null;
    }
    return item.value;
};

const set = async (
    serverId: string,
    provider: string,
    kind: string,
    hash: string,
    value: string,
    expiresAt?: number,
) => {
    const data = await load();
    data.items[keyOf(serverId, provider, kind, hash)] = {
        value,
        expiresAt: expiresAt || undefined,
        updatedAt: Date.now(),
    };
    await save();
};

const remove = async (
    serverId: string,
    provider: string,
    kind: string,
    hash: string,
) => {
    const data = await load();
    delete data.items[keyOf(serverId, provider, kind, hash)];
    await save();
};

const deleteByServer = async (serverId: string) => {
    if (!serverId) {
        return;
    }
    const data = await load();
    let changed = false;
    for (const key of Object.keys(data.items)) {
        if (key.startsWith(serverId + ":")) {
            delete data.items[key];
            changed = true;
        }
    }
    if (changed) {
        await save();
    }
};

const cleanupExpired = async () => {
    const data = await load();
    let changed = false;
    const now = Date.now();
    for (const key of Object.keys(data.items)) {
        if (data.items[key].expiresAt && data.items[key].expiresAt! <= now) {
            delete data.items[key];
            changed = true;
        }
    }
    if (changed) {
        await save();
    }
};

const debug = async () => {
    return maskObject(await load());
};

export const Assets = {
    get,
    set,
    remove,
    deleteByServer,
    cleanupExpired,
    debug,
};
