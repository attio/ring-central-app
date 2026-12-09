import {kv} from "attio/server"
import {z} from "zod"
import type {TelephonySessionEvent} from "../ringcentral-api/telephony-session-event"
import {createLogger} from "../utils/logger"

const logger = createLogger("call events")

const EVENT_TTL_SECONDS = 24 * 60 * 60 // 1 day

const StoredPartySchema = z.object({
    extensionId: z.string().nullable(),
    direction: z.enum(["Inbound", "Outbound"]).nullable(),
    status: z.string(),
})

// kv gives back `unknown`, so a stored event is parsed on read. The type comes from the schema so
// the two can't drift apart.
const StoredEventSchema = z.object({
    eventTime: z.string(),
    parties: z.array(StoredPartySchema),
})

/** What one event says about the call, without the numbers and names in it. */
export type StoredCallEvent = z.infer<typeof StoredEventSchema>

export function toStoredCallEvent(event: TelephonySessionEvent): StoredCallEvent {
    return {
        eventTime: event.eventTime,
        parties: event.parties.map((party) => ({
            extensionId: party.extensionId ?? null,
            direction: party.direction ?? null,
            status: party.status.code,
        })),
    }
}

const eventKey = ({telephonySessionId, sequence}: {telephonySessionId: string; sequence: number}) =>
    `ringcentral-call:${telephonySessionId}:${sequence}`

export async function storeCallEvent(event: TelephonySessionEvent): Promise<void> {
    await kv.set(eventKey(event), toStoredCallEvent(event), {ttlInSeconds: EVENT_TTL_SECONDS})
}

const CallEndSchema = z.object({
    /** The counterparty's `Disconnected` event that ended the call. */
    sequence: z.number().int(),
    outcome: z.string(),
})

/** When the call was worked out and what it came to, without the numbers and names. */
export type CallEnd = z.infer<typeof CallEndSchema>

const callEndKey = (telephonySessionId: string) => `ringcentral-call-end:${telephonySessionId}`

export async function storeCallEnd({
    telephonySessionId,
    callEnd,
}: {
    telephonySessionId: string
    callEnd: CallEnd
}): Promise<void> {
    await kv.set(callEndKey(telephonySessionId), callEnd, {ttlInSeconds: EVENT_TTL_SECONDS})
}

export async function loadCallEnd(telephonySessionId: string): Promise<CallEnd | undefined> {
    const stored = await kv.get(callEndKey(telephonySessionId))
    if (stored === null) return undefined

    const parsed = CallEndSchema.safeParse(stored.value)
    if (!parsed.success) {
        logger.error("Unexpected stored call end", parsed.error.issues)
        return undefined
    }
    return parsed.data
}

/** The stored events of a call up to a sequence number. */
export async function loadCallEvents({
    telephonySessionId,
    upToSequence,
}: {
    telephonySessionId: string
    upToSequence: number
}): Promise<Array<StoredCallEvent>> {
    const keys = Array.from({length: upToSequence}, (_, index) =>
        eventKey({telephonySessionId, sequence: index + 1})
    )
    const found = await kv.mget(keys)

    return Object.values(found).flatMap((stored) => {
        if (stored === null) return []
        const parsed = StoredEventSchema.safeParse(stored.value)
        if (!parsed.success) {
            logger.error("Unexpected stored call event", parsed.error.issues)
            return []
        }
        return [parsed.data]
    })
}
