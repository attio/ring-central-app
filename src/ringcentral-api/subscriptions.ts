import {type AsyncResult, complete, isErrored, map} from "@attio/fetchable"
import {z} from "zod"
import {requestRingCentral, type RingCentralApiError} from "./client"

/** Every status change of every call in the account. */
const TELEPHONY_SESSIONS_EVENT = "/restapi/v1.0/account/~/telephony/sessions"

/**
 * RingCentral's maximum `expiresIn` for a `WebHook` subscription (10 years), so it never needs renewing.
 * @see `expiresIn` on `UpdateSubscriptionRequest` (which `CreateSubscriptionRequest` extends) in https://netstorage.ringcentral.com/dpw/api-reference/specs/rc-platform.yml
 */
const WEBHOOK_MAX_EXPIRES_IN_SECONDS = 315_360_000

const SubscriptionSchema = z.object({id: z.string()})

/** RingCentral sends `verificationToken` back as the `Verification-Token` header of each event. */
export async function createTelephonySessionsSubscription({
    token,
    address,
    verificationToken,
}: {
    token: string
    address: string
    verificationToken: string
}): AsyncResult<{subscriptionId: string}, RingCentralApiError> {
    return map(
        await requestRingCentral({
            token,
            method: "POST",
            path: "/subscription",
            body: {
                eventFilters: [TELEPHONY_SESSIONS_EVENT],
                deliveryMode: {transportType: "WebHook", address, verificationToken},
                expiresIn: WEBHOOK_MAX_EXPIRES_IN_SECONDS,
            },
            schema: SubscriptionSchema,
        }),
        ({id}) => ({subscriptionId: id})
    )
}

export async function deleteSubscription({
    token,
    subscriptionId,
}: {
    token: string
    subscriptionId: string
}): AsyncResult<void, RingCentralApiError> {
    const deletedResult = await requestRingCentral({
        token,
        method: "DELETE",
        path: `/subscription/${encodeURIComponent(subscriptionId)}`,
    })

    if (isErrored(deletedResult) && deletedResult.error.code !== "NOT_FOUND") return deletedResult
    return complete(undefined)
}
