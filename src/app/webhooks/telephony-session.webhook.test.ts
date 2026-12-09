import {complete, errored} from "@attio/fetchable"
import {kv} from "attio/server"
import {beforeEach, describe, expect, it, vi} from "vitest"
import telephonySessionWebhook from "./telephony-session.webhook"

const mocks = vi.hoisted(() => ({
    findPeopleByPhone: vi.fn(),
    getAgentForExtension: vi.fn(),
    logCallActivity: vi.fn(),
    logger: {log: vi.fn(), error: vi.fn()},
}))

vi.mock("../../attio/people", () => ({findPeopleByPhone: mocks.findPeopleByPhone}))
vi.mock("../../ringcentral-api/agents", () => ({
    getAgentForExtension: mocks.getAgentForExtension,
}))
vi.mock("../../activities/call-activity", () => ({logCallActivity: mocks.logCallActivity}))
vi.mock("../../utils/logger", () => ({createLogger: () => mocks.logger}))

const TOKEN = "verification-token"
const AGENT = "809646016"
let sessionCount = 0
let session = ""

function telephonySessionEvent({
    sequence,
    eventTime,
    party,
}: {
    sequence: number
    eventTime: string
    party: Record<string, unknown>
}) {
    return {
        uuid: `uuid-${sequence}`,
        event: "/restapi/v1.0/account/809646016/telephony/sessions",
        body: {
            sequence,
            telephonySessionId: session,
            eventTime: `2020-06-23T${eventTime}Z`,
            origin: {type: "Call"},
            parties: [party],
        },
    }
}

const agentParty = (code: string) => ({
    extensionId: AGENT,
    direction: "Outbound",
    from: {phoneNumber: "+18003151571", extensionId: AGENT},
    to: {phoneNumber: "+14083388064"},
    status: {code, rcc: false},
    missedCall: false,
})

const counterparty = (code: string) => ({
    direction: "Inbound",
    from: {phoneNumber: "+18003151571", name: "Ada Agent", extensionId: AGENT},
    to: {phoneNumber: "+14083388064"},
    status: {code, rcc: false},
    missedCall: false,
})

function send(body: unknown, headers: Record<string, string> = {"Verification-Token": TOKEN}) {
    return telephonySessionWebhook(
        new Request("https://attio.example/webhook", {
            method: "POST",
            headers,
            body: JSON.stringify(body),
        })
    )
}

beforeEach(async () => {
    vi.clearAllMocks()
    session = `s-${++sessionCount}`
    await kv.set("ringcentral-webhook-verification-token", TOKEN)
    mocks.findPeopleByPhone.mockResolvedValue(complete([{recordId: "record-1", name: "Grace"}]))
    mocks.getAgentForExtension.mockResolvedValue(complete({email: "ada@example.com"}))
    mocks.logCallActivity.mockResolvedValue(complete(undefined))
})

describe(telephonySessionWebhook, () => {
    it("sends back the validation token of a new subscription", async () => {
        const response = await telephonySessionWebhook(
            new Request("https://attio.example/webhook", {
                method: "POST",
                headers: {"Validation-Token": "check-me"},
            })
        )

        expect(response.status).toBe(200)
        expect(response.headers.get("Validation-Token")).toBe("check-me")
    })

    it("rejects an event without our verification token", async () => {
        const body = telephonySessionEvent({
            sequence: 2,
            eventTime: "01:19:21.627",
            party: agentParty("Setup"),
        })

        expect((await send(body, {"Verification-Token": "guess"})).status).toBe(401)
        expect((await send(body, {})).status).toBe(401)
    })

    it("logs the call when the counterparty leaves, from the events before", async () => {
        await send(
            telephonySessionEvent({
                sequence: 2,
                eventTime: "01:19:21.627",
                party: agentParty("Setup"),
            })
        )
        await send(
            telephonySessionEvent({
                sequence: 5,
                eventTime: "01:19:28.872",
                party: counterparty("Answered"),
            })
        )
        await send(
            telephonySessionEvent({
                sequence: 9,
                eventTime: "01:19:45.018",
                party: agentParty("Disconnected"),
            })
        )
        expect(mocks.logCallActivity).not.toHaveBeenCalled()

        const response = await send(
            telephonySessionEvent({
                sequence: 10,
                eventTime: "01:19:45.032",
                party: counterparty("Disconnected"),
            })
        )

        expect(response.status).toBe(200)
        expect(mocks.findPeopleByPhone).toHaveBeenCalledWith("+14083388064")
        expect(mocks.logCallActivity).toHaveBeenCalledWith({
            telephonySessionId: session,
            call: {
                direction: "Outbound",
                startedAt: "2020-06-23T01:19:21.627Z",
                endedAt: "2020-06-23T01:19:45.032Z",
                outcome: "Answered",
                extensionIds: [AGENT],
            },
            agents: [{email: "ada@example.com"}],
            people: [{recordId: "record-1", name: "Grace"}],
            phoneNumber: "+14083388064",
        })
    })

    it("logs the call without an agent whose lookup failed", async () => {
        mocks.getAgentForExtension.mockResolvedValue(errored({code: "FORBIDDEN"}))

        await send(
            telephonySessionEvent({
                sequence: 10,
                eventTime: "01:19:45.032",
                party: counterparty("Disconnected"),
            })
        )

        expect(mocks.logCallActivity).toHaveBeenCalledWith(expect.objectContaining({agents: []}))
    })

    it("doesn't log a call when nobody in Attio has the number", async () => {
        mocks.findPeopleByPhone.mockResolvedValue(complete([]))

        const response = await send(
            telephonySessionEvent({
                sequence: 10,
                eventTime: "01:19:45.032",
                party: counterparty("Disconnected"),
            })
        )

        expect(response.status).toBe(200)
        expect(mocks.logCallActivity).not.toHaveBeenCalled()
    })

    it("answers 200 when Attio fails, even when it may take the call later", async () => {
        mocks.logCallActivity.mockResolvedValue(errored({code: "RATE_LIMITED"}))
        const end = telephonySessionEvent({
            sequence: 10,
            eventTime: "01:19:45.032",
            party: counterparty("Disconnected"),
        })

        expect((await send(end)).status).toBe(200)
    })

    it("only logs an answer with a lower sequence that arrives after the end", async () => {
        await send(
            telephonySessionEvent({
                sequence: 10,
                eventTime: "01:19:45.032",
                party: counterparty("Disconnected"),
            })
        )

        const response = await send(
            telephonySessionEvent({
                sequence: 5,
                eventTime: "01:19:28.872",
                party: counterparty("Answered"),
            })
        )

        expect(response.status).toBe(200)
        expect(mocks.logCallActivity).toHaveBeenCalledTimes(1)
        expect(mocks.logger.log).toHaveBeenCalledWith(
            `Session ${session}: event 5 (Answered) arrived after the call was worked out as No answer at event 10`
        )
    })

    it("doesn't log an answer before the end, or after it with a higher sequence", async () => {
        const answered = (sequence: number) =>
            telephonySessionEvent({
                sequence,
                eventTime: "01:19:28.872",
                party: counterparty("Answered"),
            })

        await send(answered(5))
        await send(
            telephonySessionEvent({
                sequence: 10,
                eventTime: "01:19:45.032",
                party: counterparty("Disconnected"),
            })
        )
        await send(answered(11))

        expect(mocks.logger.log).not.toHaveBeenCalledWith(
            expect.stringContaining("arrived after the call was worked out")
        )
    })
})
