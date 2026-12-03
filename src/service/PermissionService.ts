import { useServerStore } from "../store/modules/server";

const serverStore = useServerStore();
export const PermissionService = {
    async checkForTask(
        biz: string,
        data: {
            serverName: string;
            serverVersion: string;
        },
    ) {
        const server = await serverStore.getByNameVersion(
            data.serverName,
            data.serverVersion,
        );
        if (!server) {
            throw "ServerNotFound";
        }
        return true;
    },
};
