import {describe, expect, it} from "vitest"
import {callDirection, counterpartyPhoneNumber} from "./parties"

describe(callDirection, () => {
    it("takes the direction of an extension as it is", () => {
        expect(callDirection({extensionId: "809646016", direction: "Inbound"})).toBe("Inbound")
        expect(callDirection({extensionId: "809646016", direction: "Outbound"})).toBe("Outbound")
    })

    it("turns the counterparty's direction round", () => {
        // The counterparty made the call, so it came in.
        expect(callDirection({direction: "Outbound"})).toBe("Inbound")
        expect(callDirection({direction: "Inbound"})).toBe("Outbound")
    })

    it("has no direction for a party without one", () => {
        expect(callDirection({})).toBeUndefined()
    })
})

describe(counterpartyPhoneNumber, () => {
    it("reads the number from the counterparty's side: `from` on an inbound call, `to` on an outbound call", () => {
        const accountSide = {phoneNumber: "+18003151571", extensionId: "809646016"}
        const counterpartySide = {phoneNumber: "+14083388064"}

        expect(
            counterpartyPhoneNumber({
                direction: "Outbound",
                from: counterpartySide,
                to: accountSide,
            })
        ).toBe("+14083388064")
        expect(
            counterpartyPhoneNumber({direction: "Inbound", from: accountSide, to: counterpartySide})
        ).toBe("+14083388064")
    })

    it("gives no number when it isn't a full international one", () => {
        expect(
            counterpartyPhoneNumber({direction: "Outbound", from: {phoneNumber: "102"}})
        ).toBeUndefined()
        expect(
            counterpartyPhoneNumber({direction: "Outbound", from: {phoneNumber: "anonymous"}})
        ).toBeUndefined()
    })
})
