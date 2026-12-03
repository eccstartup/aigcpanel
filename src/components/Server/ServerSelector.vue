<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useServerStore } from "../../store/modules/server";
import { EnumServerStatus, EnumServerType } from "../../types/Server";

import { Dialog } from "../../lib/dialog";
import { mapError } from "../../lib/error";
import { goAddApiProvider } from "../../lib/server-entry";

const serverStore = useServerStore();

const select = ref<any>(null);
// 权重未就绪的模型在下拉中置灰且不可选中
const availability = (server: any) => serverStore.serverAvailability(server);
const isApi = (server: any) => server.type === EnumServerType.API;
const dotClass = (server: any) => {
    if (isApi(server)) {
        return availability(server).available ? "bg-green-500" : "bg-gray-400";
    }
    if (!availability(server).available) {
        return "bg-gray-400";
    }
    if (
        server.autoStart &&
        server.runtime?.autoStartStatus === EnumServerStatus.RUNNING
    ) {
        return "bg-green-500";
    }
    if (
        server.autoStart &&
        server.runtime?.autoStartStatus !== EnumServerStatus.RUNNING
    ) {
        return "bg-blue-500";
    }
    if (server.status === EnumServerStatus.RUNNING) {
        return "bg-blue-500 animate-pulse";
    }
    return "bg-red-700";
};
const props = defineProps<{
    functionName: string;
}>();
const recordsFilter = computed(() => {
    return serverStore.records.filter((s) =>
        s.functions.includes(props.functionName),
    );
});
// 本地模型与云厂商分组展示：API 记录没有版本/权重，也不参与置灰逻辑
const localRecords = computed(() =>
    recordsFilter.value.filter((s) => !isApi(s)),
);
const apiRecords = computed(() => recordsFilter.value.filter((s) => isApi(s)));
// 选项内容是自定义布局，显式给 label，选中后输入框才会显示名称
const localLabel = (server: any) => `${server.title} v${server.version}`;
const apiLabel = (server: any) => `${server.title} · API`;

const valueAutoStart = computed(() => {
    const server = serverStore.records.find(
        (s) => s.key === select.value?.modelValue,
    );
    return server?.autoStart;
});
const valueAutoStartStatus = computed(() => {
    const server = serverStore.records.find(
        (s) => s.key === select.value?.modelValue,
    );
    return server?.runtime.autoStartStatus || EnumServerStatus.STOPPED;
});
const valueStatus = computed(() => {
    return (
        serverStore.records.find((s) => s.key === select.value.modelValue)
            ?.status || EnumServerStatus.STOPPED
    );
});
const hasRecords = computed(() => {
    return recordsFilter.value.length > 0;
});
const emit = defineEmits({
    update: (config: any) => true,
    needModel: () => true,
});
const popupVisible = ref(false);
const doNeedModel = () => {
    popupVisible.value = false;
    emit("needModel");
};
const doAddApiProvider = () => {
    popupVisible.value = false;
    goAddApiProvider(props.functionName);
};
watch(
    () => select.value?.modelValue,
    async (value) => {
        if (!value) {
            return;
        }
        const server = await serverStore.getByKey(value);
        if (!server) {
            return;
        }
        const res = await window.$mapi.server.config(
            await serverStore.serverInfo(server),
        );
        if (res.code) {
            Dialog.tipError(mapError(res.msg));
            return;
        }
        emit("update", res.data);
    },
);
</script>

<template>
    <a-select
        ref="select"
        v-model:popup-visible="popupVisible"
        :placeholder="$t('model.select')"
        size="small"
        class="min-w-64"
        style="height: 32px"
    >
        <a-optgroup :label="$t('model.localModel')">
            <a-option
                v-for="server in localRecords"
                :key="server.key"
                :value="server.key"
                :label="localLabel(server)"
                :disabled="!availability(server).available"
            >
                <div
                    class="flex items-center py-2 flex-nowrap truncate no-wrap"
                >
                    <div
                        class="w-2 h-2 rounded-full mr-1 flex-shrink-0"
                        :class="dotClass(server)"
                    ></div>
                    <div
                        class="text-xs flex-grow"
                        :class="
                            availability(server).available
                                ? ''
                                : 'text-gray-400'
                        "
                    >
                        {{ server.title }}
                        v{{ server.version }}
                    </div>
                    <div
                        v-if="!availability(server).available"
                        class="text-xs text-gray-400 ml-2 flex-shrink-0"
                    >
                        {{ availability(server).reason }}
                    </div>
                </div>
            </a-option>
            <a-option v-if="localRecords.length === 0" disabled>
                <div class="text-xs py-2">
                    {{ $t("apiProvider.selectorNoLocal") }}
                </div>
            </a-option>
        </a-optgroup>
        <a-optgroup
            v-if="apiRecords.length > 0"
            :label="$t('apiProvider.filterApi')"
        >
            <a-option
                v-for="server in apiRecords"
                :key="server.key"
                :value="server.key"
                :label="apiLabel(server)"
                :disabled="!availability(server).available"
            >
                <div
                    class="flex items-center py-2 flex-nowrap truncate no-wrap"
                >
                    <div
                        class="w-2 h-2 rounded-full mr-1 flex-shrink-0"
                        :class="dotClass(server)"
                    ></div>
                    <div class="text-xs flex-grow truncate">
                        {{ server.title }}
                        <a-tag
                            size="small"
                            color="purple"
                            class="ml-1 rounded-lg"
                        >
                            API
                        </a-tag>
                    </div>
                    <div
                        v-if="!availability(server).available"
                        class="text-xs text-gray-400 ml-2 flex-shrink-0"
                    >
                        {{ availability(server).reason }}
                    </div>
                </div>
            </a-option>
        </a-optgroup>
        <template #footer>
            <div class="py-1">
                <a-button
                    type="text"
                    long
                    class="!h-9 !justify-start !px-3 !text-sm !text-[var(--color-primary)]"
                    @click="doNeedModel"
                >
                    <template #icon>
                        <icon-plus />
                    </template>
                    {{ $t("apiProvider.selectorImport") }}
                </a-button>
                <a-button
                    type="text"
                    long
                    class="!h-9 !justify-start !px-3 !text-sm !text-[var(--color-primary)]"
                    @click="doAddApiProvider"
                >
                    <template #icon>
                        <icon-cloud />
                    </template>
                    {{ $t("apiProvider.selectorAdd") }}
                </a-button>
            </div>
        </template>
        <template #label="{ data }">
            <div class="text-sm flex items-center flex-nowrap truncate no-wrap">
                <div
                    v-if="
                        valueAutoStart &&
                        valueAutoStartStatus === EnumServerStatus.RUNNING
                    "
                    class="w-2 h-2 bg-green-500 rounded-full mr-1 flex-shrink-0"
                ></div>
                <div
                    v-else-if="
                        valueAutoStart &&
                        valueAutoStartStatus !== EnumServerStatus.RUNNING
                    "
                    class="w-2 h-2 bg-blue-500 rounded-full mr-1 flex-shrink-0"
                ></div>
                <div
                    v-else-if="valueStatus === EnumServerStatus.RUNNING"
                    class="w-2 h-2 bg-green-500 rounded-full mr-1 flex-shrink-0"
                ></div>
                <div
                    v-else
                    class="w-2 h-2 bg-red-700 rounded-full mr-1 flex-shrink-0"
                ></div>
                <div v-if="hasRecords">
                    {{ data?.label }}
                </div>
                <div v-else>
                    {{ $t("empty.noModel") }}
                </div>
            </div>
        </template>
    </a-select>
</template>
