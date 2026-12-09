import {type AsyncResult, complete, errored, isErrored, map, type Result} from "@attio/fetchable"
import {z} from "zod"
import {attio, ATTIO_API_URL, REQUEST_BUDGET_MS} from "../attio/rest/attio"
import type {AttioApiError} from "../attio/rest/error"
import {createLogger} from "../utils/logger"
import {
    ACTIVITY_DEFINITIONS,
    type ActivityDefinition,
    type AttributeDefinition,
} from "./activity-definitions"

const logger = createLogger("ringcentral activities")

const AttributesSchema = z.object({data: z.array(z.object({api_slug: z.string()}))})

/** A CONFLICT means the activity or attribute already exists. Something created it after our check, e.g. a call write setting up the same activity. */
function ignoreConflict(result: Result<unknown, AttioApiError>): Result<void, AttioApiError> {
    return isErrored(result) && result.error.code !== "CONFLICT" ? result : complete(undefined)
}

async function createActivity(definition: ActivityDefinition): AsyncResult<void, AttioApiError> {
    return ignoreConflict(
        await attio.post({
            url: `${ATTIO_API_URL}/activities`,
            body: {
                data: {
                    api_slug: definition.apiSlug,
                    singular_noun: definition.singularNoun,
                    plural_noun: definition.pluralNoun,
                    extends: definition.extends,
                },
            },
        })
    )
}

async function listAttributeSlugs(
    definition: ActivityDefinition
): AsyncResult<ReadonlySet<string>, AttioApiError> {
    return map(
        await attio.get({
            url: `${ATTIO_API_URL}/activities/${definition.apiSlug}/attributes`,
            schema: AttributesSchema,
        }),
        ({data}) => new Set(data.map(({api_slug}) => api_slug))
    )
}

async function createAttribute({
    activity,
    attribute,
}: {
    activity: string
    attribute: AttributeDefinition
}): AsyncResult<void, AttioApiError> {
    return ignoreConflict(
        await attio.post({
            url: `${ATTIO_API_URL}/activities/${activity}/attributes`,
            body: {
                data: {
                    title: attribute.title,
                    description: attribute.description,
                    api_slug: attribute.apiSlug,
                    type: attribute.type,
                    is_required: false,
                    is_unique: attribute.isUnique === true,
                    is_multiselect: false,
                    config: {},
                },
            },
        })
    )
}

/** Makes an Attio call only when it can finish by `deadline`, so a run under a time limit isn't stopped part way. */
async function beforeDeadline<T>(
    deadline: number,
    call: () => AsyncResult<T, AttioApiError>
): AsyncResult<T, AttioApiError> {
    if (Date.now() + REQUEST_BUDGET_MS > deadline) return errored({code: "TIMEOUT"})
    return call()
}

/**
 * Creates the activity if it's missing, then any attributes it's missing. Returns false when
 * everything already existed. Makes no call that could end after `deadline`.
 */
export async function setUpActivity(
    definition: ActivityDefinition,
    deadline: number
): AsyncResult<boolean, AttioApiError> {
    const existingResult = await beforeDeadline(deadline, () =>
        attio.get({url: `${ATTIO_API_URL}/activities/${definition.apiSlug}`})
    )
    if (isErrored(existingResult) && existingResult.error.code !== "NOT_FOUND") {
        return existingResult
    }
    const isNew = isErrored(existingResult)

    const existingSlugsResult = isNew
        ? map(
              await beforeDeadline(deadline, () => createActivity(definition)),
              () => new Set<string>()
          )
        : await beforeDeadline(deadline, () => listAttributeSlugs(definition))
    if (isErrored(existingSlugsResult)) return existingSlugsResult

    const missingAttributes = definition.attributes.filter(
        ({apiSlug}) => !existingSlugsResult.value.has(apiSlug)
    )
    if (missingAttributes.length === 0) return complete(isNew)

    // Sequentially, not in parallel: Attio shows attributes in the order they were created.
    for (const attribute of missingAttributes) {
        const createdResult = await beforeDeadline(deadline, () =>
            createAttribute({activity: definition.apiSlug, attribute})
        )
        if (isErrored(createdResult)) return createdResult
    }

    return complete(true)
}

/**
 * Sets up every activity, with no Attio call that could end after `deadline`. Logs each one that
 * fails, and returns their errors (empty when all succeeded).
 */
export async function ensureActivities({
    deadline,
}: {
    deadline: number
}): Promise<Array<AttioApiError>> {
    const failures = await Promise.all(
        Object.values<ActivityDefinition>(ACTIVITY_DEFINITIONS).map(async (definition) => {
            const result = await setUpActivity(definition, deadline)

            if (isErrored(result)) {
                logger.error(
                    `Could not set up the ${definition.apiSlug} activity (${result.error.code})`
                )
                return [result.error]
            }
            if (result.value) logger.log(`Set up the ${definition.apiSlug} activity`)
            return []
        })
    )
    return failures.flat()
}
