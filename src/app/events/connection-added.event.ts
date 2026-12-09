import {isErrored} from "@attio/fetchable"
import {
    type Connection,
    createWebhookHandler,
    deleteWebhookHandler,
    updateWebhookHandler,
} from "attio/server"
import {ensureActivities} from "../../activities/ensure-activities"
import type {RingCentralApiError} from "../../ringcentral-api/client"
import {
    createTelephonySessionsSubscription,
    deleteSubscription,
} from "../../ringcentral-api/subscriptions"
import {createVerificationToken} from "../../ringcentral-api/verification-token"
import {createLogger} from "../../utils/logger"

const logger = createLogger("connection-added")

/** Every Attio call in the activity setup ends by then, inside the 30s server limit. */
const SETUP_DEADLINE_MS = 25_000

function subscriptionFailedMessage(error: RingCentralApiError): string {
    switch (error.code) {
        case "UNAUTHORIZED":
        case "FORBIDDEN":
            return "RingCentral did not allow Attio to receive call events. Check that the RingCentral app has the Call Control and Read Accounts permissions, then connect again."
        case "RATE_LIMITED":
        case "RINGCENTRAL_API_ERROR":
        case "TIMEOUT":
        case "NETWORK_ERROR":
            return "Could not reach RingCentral to subscribe to call events. Please try again."
        case "NOT_FOUND":
        case "INVALID_REQUEST":
        case "UNEXPECTED_ERROR":
            return "An unexpected error occurred when calling RingCentral's API."
    }
}

export default async function connectionAdded({connection}: {connection: Connection}) {
    const startedAt = Date.now()

    // The workspace connection receives every call in the account. The user connection is for dialing only.
    if (connection.ownedBy.type !== "workspace") return

    logger.log("Workspace connection added, subscribing to RingCentral call events")

    const handler = await createWebhookHandler({fileName: "telephony-session"})
    const verificationToken = await createVerificationToken()

    const subscriptionResult = await createTelephonySessionsSubscription({
        token: connection.value,
        address: handler.url,
        verificationToken,
    })
    if (isErrored(subscriptionResult)) {
        const {error} = subscriptionResult
        logger.error(`Failed to subscribe to RingCentral call events (${error.code})`)
        await deleteWebhookHandler(handler.id)
        throw new Error(subscriptionFailedMessage(error))
    }

    const {subscriptionId} = subscriptionResult.value
    // connection-removed finds the subscription through its handler, and doesn't run for a
    // connection that was never saved. So a failure here deletes both before the connection is rejected.
    try {
        await updateWebhookHandler(handler.id, {externalWebhookId: subscriptionId})
    } catch (error) {
        logger.error(
            `Failed to save subscription ${subscriptionId} on its webhook handler, deleting both`,
            error
        )
        const deletedResult = await deleteSubscription({token: connection.value, subscriptionId})
        if (isErrored(deletedResult)) {
            logger.error(
                `Failed to delete RingCentral subscription ${subscriptionId} (${deletedResult.error.code})`
            )
        }
        await deleteWebhookHandler(handler.id)
        throw error
    }
    logger.log(`Subscribed to RingCentral call events with subscription ${subscriptionId}`)

    // After the subscription, so a slow Attio can't fail the connection. What this leaves out is
    // set up when a call is first written.
    await ensureActivities({deadline: startedAt + SETUP_DEADLINE_MS})
}
