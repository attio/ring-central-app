import {complete, errored} from "@attio/fetchable"
import {beforeEach, describe, expect, it, vi} from "vitest"
import {getAgentForExtension} from "./agents"

const mocks = vi.hoisted(() => ({
    requestRingCentral: vi.fn(),
    logger: {log: vi.fn(), error: vi.fn()},
}))

vi.mock("./client", () => ({requestRingCentral: mocks.requestRingCentral}))
vi.mock("../utils/logger", () => ({createLogger: () => mocks.logger}))

let extensionCount = 0
let extensionId = ""

beforeEach(() => {
    vi.clearAllMocks()
    extensionId = `extension-${++extensionCount}`
})

describe(getAgentForExtension, () => {
    it("looks up a User extension in RingCentral once and caches the agent", async () => {
        mocks.requestRingCentral.mockResolvedValue(
            complete({type: "User", contact: {email: "ada@example.com"}})
        )

        const first = await getAgentForExtension({
            token: "token",
            connectionId: "connection-1",
            extensionId,
        })
        const second = await getAgentForExtension({
            token: "token",
            connectionId: "connection-1",
            extensionId,
        })

        expect(first).toEqual(complete({email: "ada@example.com"}))
        expect(second).toEqual(first)
        expect(mocks.requestRingCentral).toHaveBeenCalledTimes(1)
    })

    it("doesn't use what another connection cached", async () => {
        mocks.requestRingCentral
            .mockResolvedValueOnce(complete({type: "User", contact: {email: "ada@example.com"}}))
            .mockResolvedValueOnce(complete({type: "IvrMenu", contact: {}}))

        await getAgentForExtension({token: "token", connectionId: "connection-1", extensionId})
        const afterReconnect = await getAgentForExtension({
            token: "token",
            connectionId: "connection-2",
            extensionId,
        })

        expect(afterReconnect).toEqual(complete(null))
        expect(mocks.requestRingCentral).toHaveBeenCalledTimes(2)
    })

    it("caches an extension that isn't an agent", async () => {
        mocks.requestRingCentral.mockResolvedValue(complete({type: "IvrMenu", contact: {}}))

        await getAgentForExtension({token: "token", connectionId: "connection-1", extensionId})
        const second = await getAgentForExtension({
            token: "token",
            connectionId: "connection-1",
            extensionId,
        })

        expect(second).toEqual(complete(null))
        expect(mocks.requestRingCentral).toHaveBeenCalledTimes(1)
    })

    it("takes a person's extension with no email as no agent", async () => {
        mocks.requestRingCentral.mockResolvedValue(complete({type: "User", contact: {}}))

        expect(
            await getAgentForExtension({token: "token", connectionId: "connection-1", extensionId})
        ).toEqual(complete(null))
    })

    it("doesn't cache a failed lookup", async () => {
        mocks.requestRingCentral
            .mockResolvedValueOnce(errored({code: "TIMEOUT"}))
            .mockResolvedValueOnce(complete({type: "User", contact: {email: "ada@example.com"}}))

        expect(
            await getAgentForExtension({token: "token", connectionId: "connection-1", extensionId})
        ).toEqual(errored({code: "TIMEOUT"}))
        expect(
            await getAgentForExtension({token: "token", connectionId: "connection-1", extensionId})
        ).toEqual(complete({email: "ada@example.com"}))
    })
})
