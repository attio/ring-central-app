import {isComplete, isErrored} from "@attio/fetchable"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {z} from "zod"
import {attio} from "./attio"

const mocks = vi.hoisted(() => ({logger: {log: vi.fn(), error: vi.fn()}}))

vi.mock("../../utils/logger", () => ({createLogger: () => mocks.logger}))

const URL_UNDER_TEST = "https://api.attio.com/v2/activities"

function rateLimited(retryAfter?: string): Response {
    return new Response(null, {
        status: 429,
        headers: retryAfter === undefined ? {} : {"Retry-After": retryAfter},
    })
}

function stubFetch(...responses: Array<Response>) {
    const fetchMock = vi.fn(async () => responses.shift() ?? new Response(null, {status: 500}))
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
}

beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    // Fake timers don't reach AbortSignal.timeout's own timer, so time it out with a faked one.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const controller = new AbortController()
        setTimeout(() => controller.abort(), ms)
        return controller.signal
    })
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe(attio.get, () => {
    it("retries a rate-limited call, waiting until the reset Attio gives", async () => {
        vi.setSystemTime(new Date("2026-10-16T12:00:00Z"))
        const fetchMock = stubFetch(
            rateLimited("Fri, 16 Oct 2026 12:00:02 GMT"),
            new Response(JSON.stringify({data: []}))
        )

        const pending = attio.get({
            url: URL_UNDER_TEST,
            schema: z.object({data: z.array(z.unknown())}),
        })
        await vi.advanceTimersByTimeAsync(1_999)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)

        expect(isComplete(await pending)).toBe(true)
        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it("gives up as rate limited after two retries", async () => {
        const fetchMock = stubFetch(rateLimited(), rateLimited(), rateLimited())

        const pending = attio.get({url: URL_UNDER_TEST, schema: z.unknown()})
        await vi.runAllTimersAsync()
        const result = await pending

        expect(isErrored(result) && result.error.code).toBe("RATE_LIMITED")
        expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it("gives up on a call Attio doesn't answer in time", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(
                (_url: string, init: RequestInit) =>
                    new Promise((_resolve, reject) => {
                        init.signal?.addEventListener("abort", () => reject(new Error("aborted")))
                    })
            )
        )

        const pending = attio.get({url: URL_UNDER_TEST, schema: z.unknown()})
        await vi.advanceTimersByTimeAsync(10_000)
        const result = await pending

        expect(isErrored(result) && result.error.code).toBe("TIMEOUT")
    })

    it("tells a missing attribute apart from other rejected writes", async () => {
        stubFetch(
            new Response(
                JSON.stringify({
                    code: "value_not_found",
                    message: 'Cannot find attribute with slug/ID "line_name".',
                }),
                {status: 400}
            ),
            new Response(
                JSON.stringify({
                    code: "value_not_found",
                    message:
                        'No attribute was found for matching_attribute slug/ID "ringcentral_telephony_session_id".',
                }),
                {status: 400}
            ),
            new Response(
                JSON.stringify({
                    code: "value_not_found",
                    message: 'Cannot find select option with title "inbound".',
                }),
                {status: 400}
            )
        )

        const missing = await attio.get({url: URL_UNDER_TEST, schema: z.unknown()})
        const missingMatching = await attio.get({url: URL_UNDER_TEST, schema: z.unknown()})
        const missingOption = await attio.get({url: URL_UNDER_TEST, schema: z.unknown()})

        expect(isErrored(missing) && missing.error.code).toBe("UNKNOWN_ATTRIBUTE")
        expect(isErrored(missingMatching) && missingMatching.error.code).toBe("UNKNOWN_ATTRIBUTE")
        expect(isErrored(missingOption) && missingOption.error.code).toBe("INVALID_REQUEST")
    })

    it("logs a rejected write without the phone number Attio quotes", async () => {
        stubFetch(
            new Response(
                JSON.stringify({
                    code: "value_not_found",
                    message: 'Cannot find target record with value "+15551234567".',
                }),
                {status: 400}
            )
        )

        await attio.post({url: URL_UNDER_TEST, body: {}, schema: z.unknown()})

        expect(mocks.logger.error).toHaveBeenCalledWith(
            'POST /v2/activities failed with 400 (INVALID_REQUEST); value_not_found: Cannot find target record with value "[REDACTED]".'
        )
    })
})
