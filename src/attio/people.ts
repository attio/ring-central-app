import {type AsyncResult, complete, map} from "@attio/fetchable"
import {z} from "zod"
import {attio, ATTIO_API_URL} from "./rest/attio"
import type {AttioApiError} from "./rest/error"

const PeopleSchema = z.object({
    data: z.array(
        z.object({
            id: z.object({record_id: z.string()}),
            values: z.object({name: z.array(z.object({full_name: z.string()}))}),
        })
    ),
})

export type PersonMatch = {recordId: string; name: string | undefined}

export async function findPeopleByPhone(
    phoneNumber: string
): AsyncResult<Array<PersonMatch>, AttioApiError> {
    const digits = phoneNumber.replace(/[^0-9]/g, "")
    // With no digits, no number can match, so there is nothing to ask Attio.
    if (digits.length === 0) return complete([])

    return map(
        await attio.post({
            url: `${ATTIO_API_URL}/objects/people/records/query`,
            // Attio compares with the E.164 number it keeps for each phone number, so the whole number must match.
            // @see https://docs.attio.com/rest-api/attribute-types/attribute-types-phone-number#filtering
            body: {filter: {phone_numbers: {phone_number: {$eq: `+${digits}`}}}},
            schema: PeopleSchema,
        }),
        ({data}) =>
            data.map((person) => ({
                recordId: person.id.record_id,
                name: person.values.name[0]?.full_name,
            }))
    )
}
