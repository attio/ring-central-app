export type AttributeDefinition = {
    apiSlug: string
    title: string
    description: string
    type: "text" | "number" | "phone-number"
    isUnique?: boolean
}

export type ActivityDefinition = {
    apiSlug: string
    singularNoun: string
    pluralNoun: string
    extends: "calls" | "interactions"
    attributes: Array<AttributeDefinition>
}

export const CALLS_ACTIVITY_SLUG = "ringcentral_calls"
/** Unique, so every event of one call updates the same record. */
export const SESSION_ID_ATTRIBUTE_SLUG = "ringcentral_telephony_session_id"

export const ACTIVITY_DEFINITIONS = {
    [CALLS_ACTIVITY_SLUG]: {
        apiSlug: CALLS_ACTIVITY_SLUG,
        singularNoun: "Call",
        pluralNoun: "Calls",
        extends: "calls",
        attributes: [
            {
                apiSlug: SESSION_ID_ATTRIBUTE_SLUG,
                title: "RingCentral session ID",
                description: "The telephony session ID of the call in RingCentral.",
                type: "text",
                isUnique: true,
            },
        ],
    },
} satisfies Record<string, ActivityDefinition>
