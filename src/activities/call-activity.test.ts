import {complete, errored} from "@attio/fetchable"
import {beforeEach, describe, expect, it, vi} from "vitest"
import type {EndedCall} from "../calls/ended-call"
import {buildCallActivityValues, type CallActivityInput, logCallActivity} from "./call-activity"

const mocks = vi.hoisted(() => ({
    attio: {put: vi.fn()},
    setUpActivity: vi.fn(),
    logger: {log: vi.fn(), error: vi.fn()},
}))

vi.mock("../attio/rest/attio", () => ({
    attio: mocks.attio,
    ATTIO_API_URL: "https://api.attio.com/v2",
}))
vi.mock("./ensure-activities", () => ({setUpActivity: mocks.setUpActivity}))
vi.mock("../utils/logger", () => ({createLogger: () => mocks.logger}))

const endedCall = (overrides: Partial<EndedCall> = {}): EndedCall => ({
    direction: "Inbound",
    startedAt: "2020-06-23T01:05:43.940Z",
    endedAt: "2020-06-23T01:06:14.812Z",
    outcome: "Answered",
    extensionIds: ["809646016"],
    ...overrides,
})

const grace = {recordId: "record-1", name: "Grace Hopper"}
const graceReference = {target_object: "people", target_record_id: "record-1"}

const input: CallActivityInput = {
    telephonySessionId: "s-718107795d564867a6f635fd81e89940",
    call: endedCall(),
    agents: [{email: "ada@example.com"}],
    people: [grace],
    phoneNumber: "+14083388064",
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.attio.put.mockResolvedValue(complete({}))
    mocks.setUpActivity.mockResolvedValue(complete(true))
})

describe(buildCallActivityValues, () => {
    it("maps an answered inbound call with the person as caller", () => {
        expect(buildCallActivityValues(input)).toStrictEqual({
            ringcentral_telephony_session_id: "s-718107795d564867a6f635fd81e89940",
            title: "Inbound call from Grace Hopper",
            timestamp: "2020-06-23T01:05:43.940Z",
            end_timestamp: "2020-06-23T01:06:14.812Z",
            direction: "Inbound",
            outcome: "Answered",
            linked_records: [graceReference],
            participants: [graceReference, "ada@example.com"],
            caller: graceReference,
        })
    })

    it("makes the agent the caller of an outbound call", () => {
        const values = buildCallActivityValues({
            ...input,
            call: endedCall({direction: "Outbound"}),
        })

        expect(values).toMatchObject({
            title: "Outbound call to Grace Hopper",
            direction: "Outbound",
            caller: "ada@example.com",
        })
    })

    it("logs a call no agent took with the people only", () => {
        const values = buildCallActivityValues({
            ...input,
            call: endedCall({outcome: "No answer"}),
            agents: [],
        })

        expect(values).toMatchObject({participants: [graceReference], caller: graceReference})
    })

    it("shows the number and names no caller when several people share it", () => {
        const values = buildCallActivityValues({
            ...input,
            people: [grace, {recordId: "record-2", name: "Alan Turing"}],
        })

        expect(values).toMatchObject({title: "Inbound call from +14083388064", caller: undefined})
    })
})

describe(logCallActivity, () => {
    it("upserts the record on the telephony session ID", async () => {
        await expect(logCallActivity(input)).resolves.toEqual(complete(undefined))

        expect(mocks.attio.put).toHaveBeenCalledWith(
            expect.objectContaining({
                url: "https://api.attio.com/v2/activities/ringcentral_calls/records?matching_attribute=ringcentral_telephony_session_id",
            })
        )
    })

    it("sets up the missing attribute, then writes the record again", async () => {
        mocks.attio.put
            .mockResolvedValueOnce(errored({code: "UNKNOWN_ATTRIBUTE"}))
            .mockResolvedValueOnce(complete({}))

        await expect(logCallActivity(input)).resolves.toEqual(complete(undefined))

        expect(mocks.setUpActivity).toHaveBeenCalledWith(
            expect.objectContaining({apiSlug: "ringcentral_calls"}),
            Number.POSITIVE_INFINITY
        )
        expect(mocks.attio.put).toHaveBeenCalledTimes(2)
    })

    it("returns the failure without writing again when setup created nothing", async () => {
        mocks.attio.put.mockResolvedValue(errored({code: "NOT_FOUND"}))
        mocks.setUpActivity.mockResolvedValue(complete(false))

        await expect(logCallActivity(input)).resolves.toEqual(errored({code: "NOT_FOUND"}))
        expect(mocks.attio.put).toHaveBeenCalledTimes(1)
    })
})
