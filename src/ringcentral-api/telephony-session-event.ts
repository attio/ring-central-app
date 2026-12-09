import {z} from "zod"

const CallEndSchema = z.object({
    phoneNumber: z.string().optional(),
    name: z.string().optional(),
    extensionId: z.string().optional(),
})

/**
 * One leg of the call. Either an extension of the connected account (an agent, an IVR menu, a
 * queue) or the counterparty, which has no extension.
 * @see https://developers.ringcentral.com/guide/notifications/event-filters/account-telephony-sessions
 */
const RingCentralPartySchema = z.object({
    /** Set when the party is an extension of the connected account. */
    extensionId: z.string().optional(),
    /** From this party's point of view: `Outbound` for the party that made the call. */
    direction: z.enum(["Inbound", "Outbound"]).optional(),
    from: CallEndSchema.optional(),
    to: CallEndSchema.optional(),
    status: z.object({
        code: z.string(),
        reason: z.string().optional(),
        rcc: z.boolean().optional(),
    }),
    missedCall: z.boolean().optional(),
})

export type RingCentralParty = z.infer<typeof RingCentralPartySchema>

export const TelephonySessionEventSchema = z.object({
    body: z.object({
        /** Counts every status change of the call, in order. Events can arrive out of order. */
        sequence: z.number().int(),
        telephonySessionId: z.string(),
        eventTime: z.string().refine((value) => Number.isFinite(Date.parse(value))),
        origin: z.object({type: z.string()}).optional(),
        parties: z.array(RingCentralPartySchema),
    }),
})

export type TelephonySessionEvent = z.infer<typeof TelephonySessionEventSchema>["body"]
