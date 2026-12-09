import {type AsyncResult, complete, isErrored} from "@attio/fetchable"
import {attio, ATTIO_API_URL} from "../attio/rest/attio"
import type {AttioApiError} from "../attio/rest/error"
import type {EndedCall} from "../calls/ended-call"
import type {PersonMatch} from "../attio/people"
import type {Agent} from "../ringcentral-api/agents"
import {createLogger} from "../utils/logger"
import {
    ACTIVITY_DEFINITIONS,
    CALLS_ACTIVITY_SLUG,
    SESSION_ID_ATTRIBUTE_SLUG,
} from "./activity-definitions"
import {setUpActivity} from "./ensure-activities"

const logger = createLogger("ringcentral activities")

type PersonReference = {target_object: "people"; target_record_id: string}
/**
 * The counterparty is an Attio person, so it's referenced by record ID. An agent is sent as a plain
 * email: Attio links the workspace member with that email, else a person, which it creates if needed.
 */
type Participant = PersonReference | string

type Direction = "Inbound" | "Outbound" | "Unknown"

export type CallActivityInput = {
    telephonySessionId: string
    call: EndedCall
    agents: ReadonlyArray<Agent>
    /** The people with the counterparty's number; at least one. */
    people: ReadonlyArray<PersonMatch>
    /** Shown in the title when no single person matched. */
    phoneNumber: string
}

/** Leave a value `undefined` to keep what the record already has on update. */
export type CallActivityValues = {
    [SESSION_ID_ATTRIBUTE_SLUG]: string
    title: string
    timestamp: string
    end_timestamp: string
    direction: Direction
    outcome: EndedCall["outcome"]
    linked_records: Array<PersonReference>
    participants: Array<Participant>
    caller: Participant | undefined
}

/** The person with the counterparty's number, when only one has it. Several could be any of them. */
function singleMatch(people: ReadonlyArray<PersonMatch>): PersonMatch | undefined {
    return people.length === 1 ? people[0] : undefined
}

function counterpartyLabel({people, phoneNumber}: CallActivityInput): string {
    return singleMatch(people)?.name || phoneNumber
}

function toPersonReference({recordId}: PersonMatch): PersonReference {
    return {target_object: "people", target_record_id: recordId}
}

function title(direction: Direction, counterparty: string): string {
    switch (direction) {
        case "Inbound":
            return `Inbound call from ${counterparty}`
        case "Outbound":
            return `Outbound call to ${counterparty}`
        case "Unknown":
            return `Call with ${counterparty}`
    }
}

export function buildCallActivityValues(input: CallActivityInput): CallActivityValues {
    const {telephonySessionId, call, agents, people} = input
    const linkedPeople = people.map(toPersonReference)
    const direction: Direction = call.direction ?? "Unknown"
    const agentEmails = agents.map(({email}) => email)
    const counterpartyMatch = singleMatch(people)
    const counterpartyCaller = counterpartyMatch && toPersonReference(counterpartyMatch)

    return {
        [SESSION_ID_ATTRIBUTE_SLUG]: telephonySessionId,
        title: title(direction, counterpartyLabel(input)),
        timestamp: new Date(call.startedAt).toISOString(),
        end_timestamp: new Date(call.endedAt).toISOString(),
        direction,
        outcome: call.outcome,
        linked_records: linkedPeople,
        participants: [...linkedPeople, ...agentEmails],
        caller: direction === "Outbound" ? agentEmails[0] : counterpartyCaller,
    }
}

async function upsertCallRecord(values: CallActivityValues): AsyncResult<void, AttioApiError> {
    return attio.put({
        url: `${ATTIO_API_URL}/activities/${CALLS_ACTIVITY_SLUG}/records?matching_attribute=${SESSION_ID_ATTRIBUTE_SLUG}`,
        body: {data: {values}},
    })
}

function isMissingSetupError(error: AttioApiError): boolean {
    return error.code === "UNKNOWN_ATTRIBUTE" || error.code === "NOT_FOUND"
}

/** Upserts on the telephony session ID, so resends are safe. Sets up a missing activity or attribute first. */
export async function logCallActivity(input: CallActivityInput): AsyncResult<void, AttioApiError> {
    const values = buildCallActivityValues(input)

    let writtenResult = await upsertCallRecord(values)

    if (isErrored(writtenResult) && isMissingSetupError(writtenResult.error)) {
        // No deadline: a call write has no other work after it.
        const setUpResult = await setUpActivity(
            ACTIVITY_DEFINITIONS[CALLS_ACTIVITY_SLUG],
            Number.POSITIVE_INFINITY
        )
        if (isErrored(setUpResult)) return setUpResult
        if (setUpResult.value) {
            logger.log(
                `Set up the missing parts of ${CALLS_ACTIVITY_SLUG}, writing session ${input.telephonySessionId} again`
            )
            writtenResult = await upsertCallRecord(values)
        }
    }

    return isErrored(writtenResult) ? writtenResult : complete(undefined)
}
