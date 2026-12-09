import {type AsyncResult, complete, errored, fromPromise, isErrored, map} from "@attio/fetchable"
import {ATTIO_API_TOKEN} from "attio/server"
import {z} from "zod"
import {createLogger} from "../../utils/logger"
import {redactPersonalData} from "../../utils/redact-personal-data"
import {type AttioApiError, mapStatusToAttioError} from "./error"

export const ATTIO_API_URL = "https://api.attio.com/v2"

const logger = createLogger("attio")
const MAX_RATE_LIMIT_RETRIES = 2
const MAX_RETRY_DELAY_MS = 3_000
/** Per request, retries included. Leaves room in the 30s server limit for the calls around it. */
export const REQUEST_BUDGET_MS = 10_000
/** A retry with less time than this left isn't worth the request. */
const MIN_ATTEMPT_MS = 1_000

type Method = "GET" | "POST" | "PUT"
type Options = {url: string; body?: unknown; schema?: z.ZodTypeAny}

const ErrorDetailSchema = z.object({code: z.string().optional(), message: z.string().optional()})

type ErrorDetail = z.infer<typeof ErrorDetailSchema>

async function readErrorDetail(response: Response): Promise<ErrorDetail> {
    const bodyResult = await fromPromise(response.json())
    if (isErrored(bodyResult)) return {}

    const parsed = ErrorDetailSchema.safeParse(bodyResult.value)
    return parsed.success ? parsed.data : {}
}

/** Attio's messages when a write names an attribute the activity doesn't have: one for a key in the record's `values`, one for the `matching_attribute` of an upsert. */
const UNKNOWN_ATTRIBUTE_MESSAGES = [
    "Cannot find attribute",
    "No attribute was found for matching_attribute",
]

/** True when a write failed because it names an attribute the activity doesn't have. Attio uses `value_not_found` for other missing values too, like a select option, so the message decides. */
function isUnknownAttribute({code, message}: ErrorDetail): boolean {
    return (
        code === "value_not_found" &&
        UNKNOWN_ATTRIBUTE_MESSAGES.some((prefix) => message?.startsWith(prefix) === true)
    )
}

function classifyError(statusError: AttioApiError, detail: ErrorDetail): AttioApiError {
    if (statusError.code === "INVALID_REQUEST" && isUnknownAttribute(detail)) {
        return {code: "UNKNOWN_ATTRIBUTE"}
    }
    return statusError
}

function retryDelayMs(response: Response, attempt: number): number {
    const resetsAt = Date.parse(response.headers.get("Retry-After") ?? "")
    const delay = Number.isFinite(resetsAt) ? resetsAt - Date.now() : 500 * 2 ** attempt
    return Math.min(Math.max(delay, 0), MAX_RETRY_DELAY_MS)
}

async function send({
    method,
    url,
    body,
    label,
    timeoutMs,
}: {
    method: Method
    url: string
    body: unknown
    label: string
    timeoutMs: number
}): AsyncResult<Response, AttioApiError> {
    const signal = AbortSignal.timeout(timeoutMs)

    const sentResult = await fromPromise(
        fetch(url, {
            method,
            headers: {
                Accept: "application/json",
                Authorization: `Bearer ${ATTIO_API_TOKEN}`,
                ...(body === undefined ? {} : {"Content-Type": "application/json"}),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal,
        })
    )
    if (!isErrored(sentResult)) return sentResult

    if (signal.aborted) {
        logger.error(`${label} timed out`)
        return errored({code: "TIMEOUT"})
    }
    logger.error(`${label} could not reach Attio`, sentResult.error)
    return errored({code: "NETWORK_ERROR"})
}

async function request(
    method: Method,
    {url, schema, body}: Options
): AsyncResult<unknown, AttioApiError> {
    const label = `${method} ${new URL(url).pathname}`
    const deadline = Date.now() + REQUEST_BUDGET_MS

    let sentResult = await send({method, url, body, label, timeoutMs: REQUEST_BUDGET_MS})
    for (let attempt = 0; attempt < MAX_RATE_LIMIT_RETRIES; attempt++) {
        if (isErrored(sentResult) || sentResult.value.status !== 429) break
        const delay = retryDelayMs(sentResult.value, attempt)
        const timeoutMs = deadline - Date.now() - delay
        if (timeoutMs < MIN_ATTEMPT_MS) break
        await new Promise((resolve) => setTimeout(resolve, delay))
        sentResult = await send({method, url, body, label, timeoutMs})
    }
    if (isErrored(sentResult)) return sentResult
    const response = sentResult.value

    if (!response.ok) {
        const statusError = mapStatusToAttioError(response.status)
        if (statusError.code === "NOT_FOUND") return errored(statusError)

        const detail = await readErrorDetail(response)
        const error = classifyError(statusError, detail)
        const parts = [detail.code, detail.message].filter((part) => part !== undefined)
        const suffix = parts.length === 0 ? "" : `; ${redactPersonalData(parts.join(": "))}`
        logger.error(`${label} failed with ${response.status} (${error.code})${suffix}`)
        return errored(error)
    }

    // Callers that pass no schema don't use the body, so don't read it.
    if (schema === undefined) return complete(undefined)

    const bodyResult = await fromPromise(response.json())
    if (isErrored(bodyResult)) {
        logger.error(`${label} returned a body that is not valid JSON`)
        return errored({code: "UNEXPECTED_ERROR"})
    }

    const parsed = schema.safeParse(bodyResult.value)
    if (!parsed.success) {
        const paths = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")
        logger.error(`${label} returned an unexpected shape at: ${paths}`)
        return errored({code: "UNEXPECTED_ERROR"})
    }

    return complete(parsed.data)
}

// A call without a schema resolves to void, and a call with one to the parsed body. These are
// overloads because a single generic signature would type the call without a schema as `any`.
function get(options: {url: string}): AsyncResult<void, AttioApiError>
function get<TSchema extends z.ZodTypeAny>(options: {
    url: string
    schema: TSchema
}): AsyncResult<z.infer<TSchema>, AttioApiError>
function get(options: {url: string; schema?: z.ZodTypeAny}): AsyncResult<unknown, AttioApiError> {
    return request("GET", options)
}

function post(options: {url: string; body: unknown}): AsyncResult<void, AttioApiError>
function post<TSchema extends z.ZodTypeAny>(options: {
    url: string
    body: unknown
    schema: TSchema
}): AsyncResult<z.infer<TSchema>, AttioApiError>
function post(options: {
    url: string
    body: unknown
    schema?: z.ZodTypeAny
}): AsyncResult<unknown, AttioApiError> {
    return request("POST", options)
}

async function put(options: {url: string; body: unknown}): AsyncResult<void, AttioApiError> {
    return map(await request("PUT", options), () => undefined)
}

export const attio = {get, post, put}
