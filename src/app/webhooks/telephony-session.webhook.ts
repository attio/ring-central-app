import {isErrored} from "@attio/fetchable"
import {getWorkspaceConnection} from "attio/server"
import {logCallActivity} from "../../activities/call-activity"
import {
    loadCallEnd,
    loadCallEvents,
    storeCallEnd,
    storeCallEvent,
    toStoredCallEvent,
} from "../../calls/call-events"
import {counterpartyPhoneNumber, isCounterparty} from "../../calls/parties"
import {eventOutcome, toEndedCall} from "../../calls/ended-call"
import {findPeopleByPhone} from "../../attio/people"
import {type Agent, getAgentForExtension} from "../../ringcentral-api/agents"
import {
    type RingCentralParty,
    type TelephonySessionEvent,
    TelephonySessionEventSchema,
} from "../../ringcentral-api/telephony-session-event"
import {isVerified} from "../../ringcentral-api/verification-token"
import {describeIssuePaths} from "../../utils/describe-issue-paths"
import {createLogger} from "../../utils/logger"

const logger = createLogger("telephony session webhook")

/** Looks up each extension's agent. Leaves out an extension whose lookup fails or that isn't an agent. */
async function findAgents(extensionIds: ReadonlyArray<string>): Promise<Array<Agent>> {
    if (extensionIds.length === 0) return []

    const {id: connectionId, value: token} = getWorkspaceConnection()
    const results = await Promise.all(
        extensionIds.map((extensionId) => getAgentForExtension({token, connectionId, extensionId}))
    )

    return results.flatMap((result, index) => {
        if (isErrored(result)) {
            logger.error(
                `Could not look up extension ${extensionIds[index]} (${result.error.code}), leaving it out`
            )
            return []
        }
        return result.value === null ? [] : [result.value]
    })
}

async function handleCallEnd({
    event,
    counterparty,
}: {
    event: TelephonySessionEvent
    counterparty: RingCentralParty
}): Promise<Response> {
    const {telephonySessionId} = event

    const phoneNumber = counterpartyPhoneNumber(counterparty)
    if (phoneNumber === undefined) {
        logger.log(`Session ${telephonySessionId} has no usable counterparty number, skipping`)
        return new Response(null, {status: 200})
    }

    // A failed Attio call still answers 200, so the call is dropped: RingCentral can suspend a
    // subscription whose address keeps failing.
    // @see https://developers.ringcentral.com/guide/notifications/webhooks/troubleshooting
    const peopleResult = await findPeopleByPhone(phoneNumber)
    if (isErrored(peopleResult)) {
        logger.error(
            `Could not look up people for session ${telephonySessionId} (${peopleResult.error.code}), dropping it`
        )
        return new Response(null, {status: 200})
    }
    const people = peopleResult.value
    if (people.length === 0) {
        logger.log(`No matching person record for session ${telephonySessionId}, skipping`)
        return new Response(null, {status: 200})
    }

    const events = await loadCallEvents({telephonySessionId, upToSequence: event.sequence - 1})
    const call = toEndedCall({events, end: toStoredCallEvent(event), counterparty})
    await storeCallEnd({
        telephonySessionId,
        callEnd: {sequence: event.sequence, outcome: call.outcome},
    })
    const agents = await findAgents(call.extensionIds)
    logger.log(
        `Session ${telephonySessionId}: ${events.length} earlier event(s), ${call.direction ?? "unknown direction"}, ${call.outcome}, ${agents.length} of ${call.extensionIds.length} extension(s) are agents, ${people.length} person record(s)`
    )

    const activityResult = await logCallActivity({
        telephonySessionId,
        call,
        agents,
        people,
        phoneNumber,
    })
    if (isErrored(activityResult)) {
        logger.error(
            `Could not log session ${telephonySessionId} (${activityResult.error.code}), dropping it`
        )
        return new Response(null, {status: 200})
    }

    logger.log(`Logged session ${telephonySessionId} as an activity`)
    return new Response(null, {status: 200})
}

/**
 * Logs an answer or voicemail that arrives after the call was worked out without it. The activity
 * is not written again: the log shows how often events arrive that late.
 */
async function logIfAfterCallEnd(event: TelephonySessionEvent): Promise<void> {
    const outcome = eventOutcome(toStoredCallEvent(event))
    if (outcome === "No answer") return

    const callEnd = await loadCallEnd(event.telephonySessionId)
    if (callEnd === undefined || event.sequence > callEnd.sequence) return

    logger.log(
        `Session ${event.telephonySessionId}: event ${event.sequence} (${outcome}) arrived after the call was worked out as ${callEnd.outcome} at event ${callEnd.sequence}`
    )
}

export default async function telephonySessionWebhook(req: Request): Promise<Response> {
    // RingCentral checks a new subscription's address by sending this header to be sent back.
    // @see https://developers.ringcentral.com/guide/notifications/webhooks/creating-webhooks
    const validationToken = req.headers.get("Validation-Token")
    if (validationToken !== null) {
        logger.log("Answering RingCentral's subscription check")
        return new Response(null, {status: 200, headers: {"Validation-Token": validationToken}})
    }

    if (!(await isVerified(req.headers.get("Verification-Token")))) {
        logger.error("Rejected an event with an invalid or missing verification token")
        return new Response(null, {status: 401})
    }

    let body: unknown
    try {
        body = await req.json()
    } catch (error) {
        logger.error("Event body is not valid JSON", error)
        return new Response(null, {status: 200})
    }

    const parsed = TelephonySessionEventSchema.safeParse(body)
    if (!parsed.success) {
        logger.error(`Unexpected event shape at: ${describeIssuePaths(parsed.error)}`)
        // Answer 200: this event won't parse next time either, and RingCentral can suspend a
        // subscription whose address keeps failing.
        // @see https://developers.ringcentral.com/guide/notifications/webhooks/troubleshooting
        return new Response(null, {status: 200})
    }

    const event = parsed.data.body
    await storeCallEvent(event)

    const counterparty = event.parties.find(
        (party) => isCounterparty(party) && party.status.code === "Disconnected"
    )
    if (counterparty === undefined) {
        await logIfAfterCallEnd(event)
        return new Response(null, {status: 200})
    }

    return handleCallEnd({event, counterparty})
}
