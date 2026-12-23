import { TaskService } from "../service/TaskService";
import { useServerStore } from "../store/modules/server";
import { TaskBiz } from "../store/modules/task";
import { asrRecordsFromSeconds } from "../lib/asr";
import { EnumServerType } from "../types/Server";

const serverStore = useServerStore();

export const SoundAsr: TaskBiz = {
    runFunc: async (bizId, bizParam) => {
        const { record, server, serverInfo } = await serverStore.prepareForTask(
            bizId,
            bizParam,
        );
        await TaskService.update(bizId, {
            status: "running",
        });
        const res = await serverStore.call(serverInfo, "asr", {
            id: serverStore.generateTaskId("SoundAsr", bizId),
            result: record.result,
            param: record.param,
            audio: record.modelConfig.audio,
        });
        if (res.code) {
            throw res.msg || "SoundAsr run fail";
        }
        if (res.data.type === "success") {
            // Local model services report record times in seconds; everything
            // after this point (storage, editor, srt export) works in
            // milliseconds. The cloud API adapters already return milliseconds,
            // so converting them here would scale their timings again.
            const records = res.data.data.records || [];
            res.data.data.records =
                server?.type === EnumServerType.API
                    ? records
                    : asrRecordsFromSeconds(records);
        }
        switch (res.data.type) {
            case "success":
                await TaskService.update(bizId, {
                    status: "success",
                    jobResult: res,
                });
                return "success";
            case "retry":
                return "retry";
            default:
                throw `unknown res.data.type : ${res.data.type}`;
        }
    },
    successFunc: async (bizId, bizParam) => {
        const { record } = await serverStore.prepareForTask(bizId, bizParam);
        await TaskService.update(bizId, {
            status: "success",
            endTime: Date.now(),
            result: {
                records: record.jobResult.data.data.records,
            },
        });
    },
    failFunc: async (bizId, msg, bizParam) => {
        await TaskService.update(bizId, {
            status: "fail",
            statusMsg: msg,
            endTime: Date.now(),
        });
    },
};
