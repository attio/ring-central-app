import {complete, errored} from "@attio/fetchable"
import {beforeEach, describe, expect, it, vi} from "vitest"
import type {ActivityDefinition} from "./activity-definitions"
import {ensureActivities} from "./ensure-activities"

const mocks = vi.hoisted(() => ({
    attio: {get: vi.fn(), post: vi.fn()},
    logger: {log: vi.fn(), error: vi.fn()},
}))

vi.mock("../attio/rest/attio", () => ({
    attio: mocks.attio,
    ATTIO_API_URL: "https://api.attio.com/v2",
    REQUEST_BUDGET_MS: 10_000,
}))
vi.mock("../utils/logger", () => ({createLogger: () => mocks.logger}))
vi.mock("./activity-definitions", () => ({
    ACTIVITY_DEFINITIONS: {
        ringcentral_calls: {
            apiSlug: "ringcentral_calls",
            singularNoun: "Call",
            pluralNoun: "Calls",
            extends: "calls",
            attributes: [
                {
                    apiSlug: "ringcentral_telephony_session_id",
                    title: "RingCentral session ID",
                    description: "ID",
                    type: "text",
                    isUnique: true,
                },
                {apiSlug: "line", title: "Line", description: "Line", type: "text"},
            ],
        },
    } satisfies Record<string, ActivityDefinition>,
}))

type CreateBody = {data: {api_slug: string}}

function createdSlugs(): Array<string> {
    return mocks.attio.post.mock.calls.map(
        ([options]) => (options.body as CreateBody).data.api_slug
    )
}

function createdData(slug: string): unknown {
    return mocks.attio.post.mock.calls
        .map(([options]) => (options.body as CreateBody).data)
        .find((data) => data.api_slug === slug)
}

/** The activity as the workspace has it: missing, or with these attributes. */
function stubActivity(state: Array<string> | "missing") {
    mocks.attio.get.mockImplementation(async ({url}: {url: string}) => {
        if (url.endsWith("/attributes")) {
            const slugs = state === "missing" ? [] : state
            return complete({data: slugs.map((api_slug) => ({api_slug}))})
        }
        return state === "missing" ? errored({code: "NOT_FOUND"}) : complete({data: {}})
    })
}

beforeEach(() => {
    vi.clearAllMocks()
    mocks.attio.post.mockResolvedValue(complete({}))
})

describe(ensureActivities, () => {
    it("creates a missing activity on the calls schema with all its attributes", async () => {
        stubActivity("missing")

        await ensureActivities({deadline: Number.POSITIVE_INFINITY})

        expect(createdSlugs()).toEqual([
            "ringcentral_calls",
            "ringcentral_telephony_session_id",
            "line",
        ])
        expect(createdData("ringcentral_calls")).toMatchObject({extends: "calls"})
        expect(createdData("ringcentral_telephony_session_id")).toMatchObject({
            type: "text",
            is_unique: true,
            is_multiselect: false,
        })
        expect(createdData("line")).toMatchObject({type: "text", is_unique: false})
    })

    it("only adds the attributes an existing activity is missing", async () => {
        stubActivity(["timestamp", "direction", "ringcentral_telephony_session_id"])

        await ensureActivities({deadline: Number.POSITIVE_INFINITY})

        expect(createdSlugs()).toEqual(["line"])
    })

    it("still adds the attributes when creating the activity conflicts", async () => {
        stubActivity("missing")
        mocks.attio.post.mockImplementation(async ({body}: {body: CreateBody}) =>
            body.data.api_slug === "ringcentral_calls" ? errored({code: "CONFLICT"}) : complete({})
        )

        await ensureActivities({deadline: Number.POSITIVE_INFINITY})

        expect(createdSlugs()).toEqual([
            "ringcentral_calls",
            "ringcentral_telephony_session_id",
            "line",
        ])
    })

    it("logs and returns why an activity couldn't be set up, without throwing", async () => {
        stubActivity("missing")
        mocks.attio.post.mockResolvedValue(errored({code: "FORBIDDEN"}))

        await expect(ensureActivities({deadline: Number.POSITIVE_INFINITY})).resolves.toEqual([
            {code: "FORBIDDEN"},
        ])

        expect(mocks.logger.error).toHaveBeenCalledWith(
            "Could not set up the ringcentral_calls activity (FORBIDDEN)"
        )
    })

    it("makes no Attio call that could end after the deadline", async () => {
        stubActivity("missing")

        await expect(ensureActivities({deadline: Date.now() + 5_000})).resolves.toEqual([
            {code: "TIMEOUT"},
        ])

        expect(mocks.attio.get).not.toHaveBeenCalled()
        expect(mocks.attio.post).not.toHaveBeenCalled()
    })
})
