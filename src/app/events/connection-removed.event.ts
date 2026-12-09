import {isErrored} from "@attio/fetchable"
import {type Connection, deleteWebhookHandler, listWebhookHandlers} from "attio/server"
import {deleteSubscription} from "../../ringcentral-api/subscriptions"
import {deleteVerificationToken} from "../../ringcentral-api/verification-token"
import {createLogger} from "../../utils/logger"

const logger = createLogger("connection-removed")

export default async function connectionRemoved({connection}: {connection: Connection}) {
    // Only the workspace connection has a subscription. Removing a user connection must not delete it.
    if (connection.ownedBy.type !== "workspace") return

    try {
        const handlers = await listWebhookHandlers()
        logger.log(
            `Workspace connection removed, tearing down ${handlers.length} webhook handler(s)`
        )

        // A failed deletion is logged, so the Attio handlers are still deleted.
        await Promise.all(
            handlers.map(async ({externalWebhookId}) => {
                if (externalWebhookId === null) return
                const result = await deleteSubscription({
                    token: connection.value,
                    subscriptionId: externalWebhookId,
                })
                if (isErrored(result)) {
                    logger.error(
                        `Failed to delete RingCentral subscription ${externalWebhookId} (${result.error.code})`
                    )
                }
            })
        )

        await Promise.all(handlers.map((handler) => deleteWebhookHandler(handler.id)))
        await deleteVerificationToken()

        logger.log("Connection teardown complete")
    } catch (error) {
        logger.error("Failed to fully tear down connection", error)
        // Don't rethrow, so the connection is still removed.
    }
}
