<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useServerStore } from "../../store/modules/server";
import { EnumServerStatus } from "../../types/Server";

import { Dialog } from "../../lib/dialog";
import { mapError } from "../../lib/error";

const serverStore = useServerStore();

const select = ref<any>(null);
// 权重未就绪的模型在下拉中置灰且不可选中
const availability = (server: any) => serverStore.serverAvailability(server);
const dotClass = (server: any) => {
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
// The dropdown is the only place the user looks for a model, so an empty list
// must offer a way out instead of ending at a disabled row. Weights that are
// not ready count as unusable too: those models can be seen but not selected.
const popupVisible = ref(false);
const availableLocalCount = computed(
    () => recordsFilter.value.filter((s) => availability(s).available).length,
);
const showModelEntry = computed(() => availableLocalCount.value === 0);
const doNeedModel = () => {
    popupVisible.value = false;
    emit("needModel");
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
                v-for="server in recordsFilter"
                :key="server.key"
                :value="server.key"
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
            <a-option v-if="recordsFilter.length === 0" disabled>
                <div class="text-xs py-2">
                    {{ $t("empty.noLocalModel") }}
                </div>
            </a-option>
        </a-optgroup>
        <template v-if="showModelEntry" #footer>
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
                    {{ $t("model.selectorEntry") }}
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
