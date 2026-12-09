import type {z} from "zod"

/** Field paths only: Zod's messages can include the received value, and events hold phone numbers and names. */
export function describeIssuePaths(error: z.ZodError): string {
    return error.issues.map((issue) => issue.path.join(".")).join(", ")
}
