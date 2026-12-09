import type {RingCentralParty} from "../ringcentral-api/telephony-session-event"

export type CallDirection = "Inbound" | "Outbound"

/** A party with no extension is the counterparty: the person outside the connected account. */
export function isCounterparty(party: Pick<RingCentralParty, "extensionId">): boolean {
    return party.extensionId === undefined
}

/**
 * The direction from the connected account's point of view. A party's own direction is from its
 * point of view, so the counterparty's is the other way round.
 */
export function callDirection(
    party: Pick<RingCentralParty, "extensionId" | "direction">
): CallDirection | undefined {
    if (party.direction === undefined) return undefined
    if (!isCounterparty(party)) return party.direction
    return party.direction === "Inbound" ? "Outbound" : "Inbound"
}

type CallSide = RingCentralParty["from"]

/**
 * Splits the counterparty's `from` and `to` into its side and the account's side. The
 * counterparty's side is `from` when it made the call and `to` when it received it.
 */
export function callSides(counterparty: Pick<RingCentralParty, "direction" | "from" | "to">): {
    counterpartySide: CallSide
    accountSide: CallSide
} {
    switch (counterparty.direction) {
        case "Outbound":
            return {counterpartySide: counterparty.from, accountSide: counterparty.to}
        case "Inbound":
            return {counterpartySide: counterparty.to, accountSide: counterparty.from}
        case undefined:
            return {counterpartySide: undefined, accountSide: undefined}
    }
}

/** Only a full international number: a short one is an internal extension number. */
export function counterpartyPhoneNumber(
    counterparty: Pick<RingCentralParty, "direction" | "from" | "to">
): string | undefined {
    const phoneNumber = callSides(counterparty).counterpartySide?.phoneNumber?.trim()
    return phoneNumber?.startsWith("+") ? phoneNumber : undefined
}
