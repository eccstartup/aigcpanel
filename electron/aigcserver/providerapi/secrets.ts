import { safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { AppEnv, waitAppEnvReady } from "../../mapi/env";
import { Log } from "../../mapi/log/main";

/**
 * 云厂商 API Key 的本地加密存储。
 *
 * - 文件：<userData>/api-secrets.json，权限 0600
 * - 使用 Electron safeStorage（macOS Keychain / Windows DPAPI / Linux keyring）
 * - 密钥永远不返回渲染层，也不写入 storage/server.json
 * - 少数 Linux 环境没有可用的 keyring：退化为明文并记录 enc=false，
 *   对话框会提示用户「当前系统不支持安全存储」。
 */

type SecretRecord = {
    enc: boolean;
    fields: Record<string, string>;
};

type SecretFile = {
    v: 1;
    servers: Record<string, SecretRecord>;
};

const VERSION = 1;

let cache: SecretFile | null = null;
let writeChain: Promise<void> = Promise.resolve();

const filePath = async (): Promise<string> => {
    await waitAppEnvReady();
    return path.join(AppEnv.userData as string, "api-secrets.json");
};

const load = async (): Promise<SecretFile> => {
    if (cache) {
        return cache;
    }
    const file = await filePath();
    try {
        if (fs.existsSync(file)) {
            const data = JSON.parse(fs.readFileSync(file, "utf8"));
            if (data && data.v === VERSION && data.servers) {
                cache = data;
                return cache as SecretFile;
            }
        }
    } catch (e) {
        Log.error("apiProvider.secrets.load", String(e));
    }
    cache = { v: VERSION, servers: {} };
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
            Log.error("apiProvider.secrets.save", String(e));
        }
    });
    await writeChain;
};

const encryptionAvailable = (): boolean => {
    try {
        return safeStorage.isEncryptionAvailable();
    } catch (e) {
        return false;
    }
};

const encrypt = (value: string): { enc: boolean; value: string } => {
    if (encryptionAvailable()) {
        try {
            return {
                enc: true,
                value: safeStorage.encryptString(value).toString("base64"),
            };
        } catch (e) {
            Log.error("apiProvider.secrets.encrypt", String(e));
        }
    }
    return { enc: false, value };
};

const decrypt = (record: SecretRecord, value: string): string => {
    if (!record.enc) {
        return value;
    }
    try {
        return safeStorage.decryptString(Buffer.from(value, "base64"));
    } catch (e) {
        Log.error("apiProvider.secrets.decrypt", String(e));
        return "";
    }
};

const get = async (serverId: string): Promise<Record<string, string>> => {
    if (!serverId) {
        return {};
    }
    const data = await load();
    const record = data.servers[serverId];
    if (!record) {
        return {};
    }
    const result: Record<string, string> = {};
    for (const field of Object.keys(record.fields)) {
        const value = decrypt(record, record.fields[field]);
        if (value) {
            result[field] = value;
        }
    }
    return result;
};

const status = async (
    serverId: string,
    fields: string[],
): Promise<Record<string, boolean>> => {
    const values = await get(serverId);
    const result: Record<string, boolean> = {};
    for (const field of fields || []) {
        result[field] = !!values[field];
    }
    return result;
};

/**
 * 合并保存。空字符串表示不修改（编辑时用户留空），显式删除请用 remove。
 */
const set = async (
    serverId: string,
    values: Record<string, string>,
): Promise<{ encrypted: boolean }> => {
    const data = await load();
    let record = data.servers[serverId];
    if (!record) {
        record = { enc: encryptionAvailable(), fields: {} };
        data.servers[serverId] = record;
    }
    let encrypted = record.enc;
    for (const field of Object.keys(values || {})) {
        const value = values[field];
        if (value === undefined || value === null || value === "") {
            continue;
        }
        const result = encrypt(String(value));
        record.fields[field] = result.value;
        encrypted = result.enc;
    }
    if (Object.keys(record.fields).length === 0) {
        delete data.servers[serverId];
    }
    await save();
    return { encrypted };
};

const remove = async (serverId: string, fields?: string[]) => {
    const data = await load();
    const record = data.servers[serverId];
    if (!record) {
        return;
    }
    if (fields && fields.length) {
        for (const field of fields) {
            delete record.fields[field];
        }
        if (Object.keys(record.fields).length === 0) {
            delete data.servers[serverId];
        }
    } else {
        delete data.servers[serverId];
    }
    await save();
};

const deleteByServer = async (serverId: string) => {
    await remove(serverId);
};

const isSecure = (): boolean => encryptionAvailable();

export const Secrets = {
    get,
    status,
    set,
    remove,
    deleteByServer,
    isSecure,
};
