import type {RingCentralParty} from "../ringcentral-api/telephony-session-event"
import type {StoredCallEvent} from "./call-events"
import {callDirection, type CallDirection, callSides} from "./parties"

type CallOutcome = "Answered" | "Left voicemail" | "No answer"

export type EndedCall = {
    direction: CallDirection | undefined
    startedAt: string
    endedAt: string
    outcome: CallOutcome
    /**
     * The extensions that made the call or answered it, or every one that rang when nobody answered.
     * Some, like an IVR menu, aren't agents. `getAgentForExtension` tells them apart.
     */
    extensionIds: Array<string>
}

function isStatus(party: StoredCallEvent["parties"][number], status: string): boolean {
    return party.status.toLowerCase() === status.toLowerCase()
}

/**
 * Answered only when a party receiving the call answers. On an inbound call, the counterparty's own party
 * is `Answered` as soon as an IVR menu picks up, so it doesn't count.
 */
function outcome(events: ReadonlyArray<StoredCallEvent>): CallOutcome {
    const parties = events.flatMap((event) => event.parties)

    if (parties.some((party) => party.direction === "Inbound" && isStatus(party, "Answered"))) {
        return "Answered"
    }
    if (parties.some((party) => isStatus(party, "VoiceMail"))) return "Left voicemail"
    return "No answer"
}

/** The outcome one event gives on its own: an answer, a voicemail, or neither. */
export function eventOutcome(event: StoredCallEvent): CallOutcome {
    return outcome([event])
}

function extensionIds({
    events,
    counterparty,
    direction,
    callOutcome,
}: {
    events: ReadonlyArray<StoredCallEvent>
    counterparty: RingCentralParty
    direction: CallDirection | undefined
    callOutcome: CallOutcome
}): Array<string> {
    // A missed call lists everyone who missed it as a participant.
    const isMissed = callOutcome !== "Answered"
    const fromEvents = events.flatMap((event) =>
        event.parties.flatMap((party) =>
            party.extensionId !== null &&
            (party.direction === "Outbound" ||
                isStatus(party, "Answered") ||
                (isMissed && party.direction === "Inbound"))
                ? [party.extensionId]
                : []
        )
    )
    // On an outbound call, the account's side of the counterparty is the extension that made it.
    const caller =
        direction === "Outbound" ? callSides(counterparty).accountSide?.extensionId : undefined

    return [...new Set(caller === undefined ? fromEvents : [caller, ...fromEvents])]
}

/** Works out a call's direction, times, outcome and agents from its stored events and the counterparty's `Disconnected` event. */
export function toEndedCall({
    events,
    end,
    counterparty,
}: {
    events: ReadonlyArray<StoredCallEvent>
    end: StoredCallEvent
    counterparty: RingCentralParty
}): EndedCall {
    const allEvents = [...events, end]
    const direction = callDirection(counterparty)
    const startedAt = allEvents
        .map((event) => event.eventTime)
        .reduce((earliest, eventTime) =>
            Date.parse(eventTime) < Date.parse(earliest) ? eventTime : earliest
        )

    const callOutcome = outcome(allEvents)

    return {
        direction,
        startedAt,
        endedAt: end.eventTime,
        outcome: callOutcome,
        extensionIds: extensionIds({
            events: allEvents,
            counterparty,
            direction,
            callOutcome,
        }),
    }
}
