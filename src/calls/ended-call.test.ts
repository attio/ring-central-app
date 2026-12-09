import {describe, expect, it} from "vitest"
import type {RingCentralParty} from "../ringcentral-api/telephony-session-event"
import type {StoredCallEvent} from "./call-events"
import {toEndedCall} from "./ended-call"

const AGENT = "809646016"
const IVR = "62242421016"
const COUNTERPARTY_NUMBER = "+14083388064"
const ACCOUNT_NUMBER = "+18003151571"

const event = (
    eventTime: string,
    extensionId: string | null,
    direction: "Inbound" | "Outbound",
    status: string
): StoredCallEvent => ({
    eventTime: `2020-06-23T${eventTime}Z`,
    parties: [{extensionId, direction, status}],
})

// Events from RingCentral's sample calls, one party each. A `null` extension is the counterparty.
const callIn = {
    events: [
        event("01:05:43.940", null, "Outbound", "Setup"),
        event("01:05:43.964", IVR, "Inbound", "Setup"),
        // The IVR menu picking up makes the counterparty `Answered`; it must not count.
        event("01:05:44.083", null, "Outbound", "Answered"),
        event("01:05:52.627", IVR, "Inbound", "Disconnected"),
        event("01:05:52.627", AGENT, "Inbound", "Setup"),
        event("01:06:00.001", AGENT, "Inbound", "Answered"),
        event("01:06:14.808", AGENT, "Inbound", "Disconnected"),
    ],
    end: event("01:06:14.812", null, "Outbound", "Disconnected"),
    counterparty: {
        direction: "Outbound",
        from: {phoneNumber: COUNTERPARTY_NUMBER},
        to: {phoneNumber: ACCOUNT_NUMBER, extensionId: IVR},
        status: {code: "Disconnected"},
    } satisfies RingCentralParty,
}

const callOut = {
    events: [
        event("01:19:21.627", AGENT, "Outbound", "Setup"),
        event("01:19:28.872", null, "Inbound", "Answered"),
        event("01:19:28.900", AGENT, "Outbound", "Answered"),
        event("01:19:45.018", AGENT, "Outbound", "Disconnected"),
    ],
    end: event("01:19:45.032", null, "Inbound", "Disconnected"),
    counterparty: {
        direction: "Inbound",
        from: {phoneNumber: ACCOUNT_NUMBER, extensionId: AGENT},
        to: {phoneNumber: COUNTERPARTY_NUMBER},
        status: {code: "Disconnected"},
    } satisfies RingCentralParty,
}

describe(toEndedCall, () => {
    it("builds an answered inbound call where an IVR menu picked up first", () => {
        expect(toEndedCall(callIn)).toStrictEqual({
            direction: "Inbound",
            startedAt: "2020-06-23T01:05:43.940Z",
            endedAt: "2020-06-23T01:06:14.812Z",
            outcome: "Answered",
            extensionIds: [AGENT],
        })
    })

    it("builds an answered outbound call", () => {
        expect(toEndedCall(callOut)).toStrictEqual({
            direction: "Outbound",
            startedAt: "2020-06-23T01:19:21.627Z",
            endedAt: "2020-06-23T01:19:45.032Z",
            outcome: "Answered",
            extensionIds: [AGENT],
        })
    })

    it("doesn't count the IVR menu picking up as an answer", () => {
        const [setup, ivrSetup, ivrPickup] = callIn.events

        expect(toEndedCall({...callIn, events: [setup, ivrSetup, ivrPickup]})).toMatchObject({
            outcome: "No answer",
        })
    })

    it("names every extension that rang on an inbound call nobody answered", () => {
        const ringing = [
            event("01:05:43.940", null, "Outbound", "Setup"),
            event("01:05:44.000", AGENT, "Inbound", "Setup"),
            event("01:05:44.100", "809646017", "Inbound", "Proceeding"),
        ]

        expect(toEndedCall({...callIn, events: ringing})).toMatchObject({
            outcome: "No answer",
            extensionIds: [AGENT, "809646017"],
        })
    })

    it("tells a voicemail from an unanswered call", () => {
        const [setup, ivrSetup, ivrPickup] = callIn.events
        const voicemail = event("01:05:50.000", AGENT, "Inbound", "VoiceMail")

        expect(
            toEndedCall({...callIn, events: [setup, ivrSetup, ivrPickup, voicemail]})
        ).toMatchObject({outcome: "Left voicemail"})
    })

    it("names the agent of an outbound call from the end event alone", () => {
        expect(toEndedCall({...callOut, events: []})).toMatchObject({
            startedAt: "2020-06-23T01:19:45.032Z",
            outcome: "No answer",
            extensionIds: [AGENT],
        })
    })

    it("takes the earliest event as the start whatever order they arrived in", () => {
        const events = [...callOut.events].reverse()

        expect(toEndedCall({...callOut, events})).toMatchObject({
            startedAt: "2020-06-23T01:19:21.627Z",
        })
    })
})
