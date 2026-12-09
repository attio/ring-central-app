import {kv, timingSafeEqual} from "attio/server"

const VERIFICATION_TOKEN_KEY = "ringcentral-webhook-verification-token"

const encoder = new TextEncoder()

/** Makes and keeps a new token for the subscription to send back with each event. */
export async function createVerificationToken(): Promise<string> {
    // RingCentral caps the token at 32 characters, so strip the UUID's dashes.
    const token = crypto.randomUUID().replace(/-/g, "")
    await kv.set(VERIFICATION_TOKEN_KEY, token)
    return token
}

export async function deleteVerificationToken(): Promise<void> {
    await kv.delete(VERIFICATION_TOKEN_KEY)
}

/** Whether an event came from our subscription. */
export async function isVerified(headerValue: string | null): Promise<boolean> {
    if (!headerValue) return false

    const stored = await kv.get(VERIFICATION_TOKEN_KEY)
    if (typeof stored?.value !== "string") return false

    // timingSafeEqual throws on buffers of different lengths. The length of a token is no secret.
    const received = encoder.encode(headerValue)
    const expected = encoder.encode(stored.value)
    return received.byteLength === expected.byteLength && timingSafeEqual(received, expected)
}
