export {timingSafeEqual} from "node:crypto"

export const ATTIO_API_TOKEN = "attio-api-token"
export const getUserConnection = () => ({value: "user-token"})
export const getWorkspaceConnection = () => ({id: "workspace-connection", value: "workspace-token"})

const store = new Map<string, unknown>()

export const kv = {
    get: async (key: string) => (store.has(key) ? {value: store.get(key)} : null),
    mget: async (keys: Array<string>) =>
        Object.fromEntries(
            keys.map((key) => [key, store.has(key) ? {value: store.get(key)} : null])
        ),
    set: async (key: string, value: unknown) => {
        store.set(key, value)
    },
    delete: async (key: string) => {
        store.delete(key)
    },
}
