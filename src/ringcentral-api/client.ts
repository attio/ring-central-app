import {type AsyncResult, complete, errored, fromPromise, isErrored} from "@attio/fetchable"
import {z} from "zod"
import {describeIssuePaths} from "../utils/describe-issue-paths"
import {createLogger} from "../utils/logger"
import {redactPersonalData} from "../utils/redact-personal-data"

const RINGCENTRAL_API_URL = "https://platform.ringcentral.com/restapi/v1.0"
/** Leaves room in the 30s server limit for the calls around it. */
const REQUEST_TIMEOUT_MS = 10_000

const logger = createLogger("ringcentral")

export type RingCentralApiError =
    | {code: "UNAUTHORIZED"}
    | {code: "FORBIDDEN"}
    | {code: "NOT_FOUND"}
    | {code: "INVALID_REQUEST"}
    | {code: "RATE_LIMITED"}
    | {code: "RINGCENTRAL_API_ERROR"}
    | {code: "TIMEOUT"}
    | {code: "NETWORK_ERROR"}
    | {code: "UNEXPECTED_ERROR"}

function mapStatusToError(status: number): RingCentralApiError {
    switch (status) {
        case 400:
        case 422:
            return {code: "INVALID_REQUEST"}
        case 401:
            return {code: "UNAUTHORIZED"}
        case 403:
            return {code: "FORBIDDEN"}
        case 404:
            return {code: "NOT_FOUND"}
        case 429:
            return {code: "RATE_LIMITED"}
        default:
            return status >= 500 ? {code: "RINGCENTRAL_API_ERROR"} : {code: "UNEXPECTED_ERROR"}
    }
}

const ErrorDetailSchema = z.object({
    errorCode: z.string().optional(),
    message: z.string().optional(),
})

async function readErrorDetail(response: Response): Promise<string> {
    const bodyResult = await fromPromise(response.json())
    if (isErrored(bodyResult)) return ""

    const parsed = ErrorDetailSchema.safeParse(bodyResult.value)
    if (!parsed.success) return ""

    const parts = [parsed.data.errorCode, parsed.data.message].filter((part) => part !== undefined)
    return parts.length === 0 ? "" : `; ${redactPersonalData(parts.join(": "))}`
}

type RequestOptions = {
    token: string
    method: "GET" | "POST" | "DELETE"
    path: string
    body?: unknown
}

/**
 * Calls RingCentral with the given token.
 *
 * The two overloads exist for the subscription calls. Creating a subscription returns a body we
 * need the `id` from, so it passes `schema` and gets the schema's type back. Deleting one returns
 * no body, so it passes no `schema`, the body isn't read, and the result is `void`.
 */
export async function requestRingCentral(
    options: RequestOptions
): AsyncResult<void, RingCentralApiError>
export async function requestRingCentral<TSchema extends z.ZodTypeAny>(
    options: RequestOptions & {schema: TSchema}
): AsyncResult<z.infer<TSchema>, RingCentralApiError>
export async function requestRingCentral({
    token,
    method,
    path,
    body,
    schema,
}: RequestOptions & {schema?: z.ZodTypeAny}): AsyncResult<unknown, RingCentralApiError> {
    const label = `${method} ${path.split("?")[0]}`
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)

    const sentResult = await fromPromise(
        fetch(`${RINGCENTRAL_API_URL}${path}`, {
            method,
            headers: {
                Accept: "application/json",
                Authorization: `Bearer ${token}`,
                ...(body === undefined ? {} : {"Content-Type": "application/json"}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal,
        })
    )
    if (isErrored(sentResult)) {
        if (signal.aborted) {
            logger.error(`${label} timed out`)
            return errored({code: "TIMEOUT"})
        }
        logger.error(`${label} could not reach RingCentral`, sentResult.error)
        return errored({code: "NETWORK_ERROR"})
    }
    const response = sentResult.value

    if (!response.ok) {
        const error = mapStatusToError(response.status)
        if (error.code === "NOT_FOUND") return errored(error)
        logger.error(
            `${label} failed with ${response.status} (${error.code})${await readErrorDetail(response)}`
        )
        return errored(error)
    }

    if (schema === undefined) return complete(undefined)

    const bodyResult = await fromPromise(response.json())
    if (isErrored(bodyResult)) {
        logger.error(`${label} returned a body that is not valid JSON`)
        return errored({code: "UNEXPECTED_ERROR"})
    }

    const parsed = schema.safeParse(bodyResult.value)
    if (!parsed.success) {
        logger.error(
            `${label} returned an unexpected shape at: ${describeIssuePaths(parsed.error)}`
        )
        return errored({code: "UNEXPECTED_ERROR"})
    }

    return complete(parsed.data)
}
