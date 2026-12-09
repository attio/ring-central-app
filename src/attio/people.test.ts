import {complete} from "@attio/fetchable"
import {beforeEach, describe, expect, it, vi} from "vitest"
import {findPeopleByPhone} from "./people"

const mocks = vi.hoisted(() => ({attio: {post: vi.fn()}}))

vi.mock("./rest/attio", () => ({attio: mocks.attio, ATTIO_API_URL: "https://api.attio.com/v2"}))

beforeEach(() => {
    vi.clearAllMocks()
    mocks.attio.post.mockResolvedValue(complete({data: []}))
})

describe(findPeopleByPhone, () => {
    it("finds people whose whole number matches, not a part of it", async () => {
        await findPeopleByPhone("+1 (408) 338-8064")

        expect(mocks.attio.post).toHaveBeenCalledWith(
            expect.objectContaining({
                body: {filter: {phone_numbers: {phone_number: {$eq: "+14083388064"}}}},
            })
        )
    })

    it("finds nobody for a number with no digits, without asking Attio", async () => {
        expect(await findPeopleByPhone("+")).toEqual(complete([]))
        expect(mocks.attio.post).not.toHaveBeenCalled()
    })
})
