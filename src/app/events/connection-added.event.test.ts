import {complete} from "@attio/fetchable"
import {beforeEach, describe, expect, it, vi} from "vitest"
import connectionAdded from "./connection-added.event"

const mocks = vi.hoisted(() => ({
    ensureActivities: vi.fn(),
    createTelephonySessionsSubscription: vi.fn(),
    deleteSubscription: vi.fn(),
    createWebhookHandler: vi.fn(),
    updateWebhookHandler: vi.fn(),
    deleteWebhookHandler: vi.fn(),
    logger: {log: vi.fn(), error: vi.fn()},
}))

vi.mock("attio/server", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    createWebhookHandler: mocks.createWebhookHandler,
    updateWebhookHandler: mocks.updateWebhookHandler,
    deleteWebhookHandler: mocks.deleteWebhookHandler,
}))
vi.mock("../../activities/ensure-activities", () => ({ensureActivities: mocks.ensureActivities}))
vi.mock("../../ringcentral-api/subscriptions", () => ({
    createTelephonySessionsSubscription: mocks.createTelephonySessionsSubscription,
    deleteSubscription: mocks.deleteSubscription,
}))
vi.mock("../../utils/logger", () => ({createLogger: () => mocks.logger}))

const workspaceConnection = {
    id: "connection-1",
    value: "token",
    connection_key: "default",
    createdBy: {type: "user" as const, id: "user-1"},
    ownedBy: {type: "workspace" as const, id: "workspace-1"},
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.createWebhookHandler.mockResolvedValue({
        id: "handler-1",
        url: "https://attio.example/hook",
    })
    mocks.createTelephonySessionsSubscription.mockResolvedValue(
        complete({subscriptionId: "subscription-1"})
    )
    mocks.deleteSubscription.mockResolvedValue(complete(undefined))
})

describe(connectionAdded, () => {
    it("sets up the activity after subscribing, and keeps the connection when that fails", async () => {
        mocks.ensureActivities.mockResolvedValue([{code: "RATE_LIMITED"}])

        await connectionAdded({connection: workspaceConnection})

        expect(mocks.updateWebhookHandler).toHaveBeenCalledWith("handler-1", {
            externalWebhookId: "subscription-1",
        })
        expect(mocks.ensureActivities).toHaveBeenCalledWith({deadline: expect.any(Number)})
        expect(mocks.ensureActivities.mock.invocationCallOrder[0]).toBeGreaterThan(
            mocks.updateWebhookHandler.mock.invocationCallOrder[0] ?? Infinity
        )
    })

    it("deletes the subscription and handler when the handler can't keep the subscription", async () => {
        mocks.ensureActivities.mockResolvedValue([])
        const failure = new Error("update failed")
        mocks.updateWebhookHandler.mockRejectedValue(failure)

        await expect(connectionAdded({connection: workspaceConnection})).rejects.toBe(failure)

        expect(mocks.deleteSubscription).toHaveBeenCalledWith({
            token: "token",
            subscriptionId: "subscription-1",
        })
        expect(mocks.deleteWebhookHandler).toHaveBeenCalledWith("handler-1")
    })
})
