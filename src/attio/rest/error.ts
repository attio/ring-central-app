export type AttioApiError =
    | {code: "INVALID_REQUEST"}
    | {code: "UNKNOWN_ATTRIBUTE"}
    | {code: "UNAUTHORIZED"}
    | {code: "FORBIDDEN"}
    | {code: "NOT_FOUND"}
    | {code: "CONFLICT"}
    | {code: "RATE_LIMITED"}
    | {code: "ATTIO_API_ERROR"}
    | {code: "TIMEOUT"}
    | {code: "NETWORK_ERROR"}
    | {code: "UNEXPECTED_ERROR"}

export function mapStatusToAttioError(status: number): AttioApiError {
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
        case 409:
            return {code: "CONFLICT"}
        case 429:
            return {code: "RATE_LIMITED"}
        default:
            return status >= 500 ? {code: "ATTIO_API_ERROR"} : {code: "UNEXPECTED_ERROR"}
    }
}
