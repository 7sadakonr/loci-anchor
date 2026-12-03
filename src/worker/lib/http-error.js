/** An error that buildServer answers with this HTTP status. */
export const httpError = (status, message) => Object.assign(new Error(message), { status });
