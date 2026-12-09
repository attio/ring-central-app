import {complete, errored} from "@attio/fetchable"
import {beforeEach, describe, expect, it, vi} from "vitest"
import {deleteSubscription} from "./subscriptions"

const mocks = vi.hoisted(() => ({requestRingCentral: vi.fn()}))

vi.mock("./client", () => ({requestRingCentral: mocks.requestRingCentral}))

beforeEach(() => {
    vi.clearAllMocks()
})

describe(deleteSubscription, () => {
    it("takes a subscription that is already gone as deleted", async () => {
        mocks.requestRingCentral.mockResolvedValue(errored({code: "NOT_FOUND"}))

        expect(await deleteSubscription({token: "token", subscriptionId: "sub-1"})).toEqual(
            complete(undefined)
        )
    })

    it("returns any other failure to the caller", async () => {
        mocks.requestRingCentral.mockResolvedValue(errored({code: "TIMEOUT"}))

        expect(await deleteSubscription({token: "token", subscriptionId: "sub-1"})).toEqual(
            errored({code: "TIMEOUT"})
        )
    })
})
