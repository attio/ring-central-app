import {type AsyncResult, complete, isErrored} from "@attio/fetchable"
import {kv} from "attio/server"
import {z} from "zod"
import {createLogger} from "../utils/logger"
import {requestRingCentral, type RingCentralApiError} from "./client"

const logger = createLogger("ringcentral agents")

/**
 * The extension types a person uses. Queues, IVR menus, shared lines and the like are not agents.
 * @see https://developers.ringcentral.com/guide/account/extensions
 */
const AGENT_EXTENSION_TYPES: ReadonlySet<string> = new Set(["User", "VirtualUser", "DigitalUser"])

const CACHE_TTL_SECONDS = 24 * 60 * 60 // 1 day

const ExtensionSchema = z.object({
    type: z.string(),
    contact: z.object({email: z.string().optional()}).optional(),
})

// kv gives back `unknown`, so a cached value is parsed on read. The type comes from the schema so
// the two can't drift apart.
const CachedExtensionSchema = z.union([
    z.object({isAgent: z.literal(true), email: z.string()}),
    z.object({isAgent: z.literal(false)}),
])

type CachedExtension = z.infer<typeof CachedExtensionSchema>

export type Agent = {email: string}

/**
 * Keyed by connection too: kv can't list keys, so a removed connection's entries can't be deleted.
 * A new connection, possibly to another RingCentral account, then never reads them.
 */
const cacheKey = ({connectionId, extensionId}: {connectionId: string; extensionId: string}) =>
    `ringcentral-extension:${connectionId}:${extensionId}`

async function lookUpExtension({
    token,
    extensionId,
}: {
    token: string
    extensionId: string
}): AsyncResult<CachedExtension, RingCentralApiError> {
    const extensionResult = await requestRingCentral({
        token,
        method: "GET",
        path: `/account/~/extension/${encodeURIComponent(extensionId)}`,
        schema: ExtensionSchema,
    })
    if (isErrored(extensionResult)) return extensionResult

    const {type, contact} = extensionResult.value
    if (!AGENT_EXTENSION_TYPES.has(type)) return complete({isAgent: false})

    const email = contact?.email
    if (email === undefined || email === "") {
        logger.log(`Extension ${extensionId} of type ${type} has no email, not an agent`)
        return complete({isAgent: false})
    }
    return complete({isAgent: true, email})
}

/** The agent behind an extension, or `null` for one no person uses. Failed lookups aren't cached. */
export async function getAgentForExtension({
    token,
    connectionId,
    extensionId,
}: {
    token: string
    connectionId: string
    extensionId: string
}): AsyncResult<Agent | null, RingCentralApiError> {
    const key = cacheKey({connectionId, extensionId})

    const cached = await kv.get(key)
    const parsed = CachedExtensionSchema.safeParse(cached?.value)
    if (parsed.success) {
        return complete(parsed.data.isAgent ? {email: parsed.data.email} : null)
    }

    const extensionResult = await lookUpExtension({token, extensionId})
    if (isErrored(extensionResult)) return extensionResult

    const extension = extensionResult.value
    await kv.set(key, extension, {ttlInSeconds: CACHE_TTL_SECONDS})
    return complete(extension.isAgent ? {email: extension.email} : null)
}
