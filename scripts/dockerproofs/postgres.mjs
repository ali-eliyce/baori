// Where the Docker proofs reach their Postgres on this machine. docker/compose.yaml publishes it on the host port of
// BAORI_POSTGRES_PUBLISH, 5432 when that is unset or empty, and the proofs must dial that same port.
import process from 'node:process'

const HIGHEST_PORT = 65_535

/** The URL of the proofs' Postgres for a BAORI_POSTGRES_PUBLISH value. Refuses one that names no fixed host port. */
export const postgresUrl = (published) => {
  const port = /^(?:127\.0\.0\.1:)?([1-9]\d{0,4})$/u.exec(published || '5432')?.[1]
  if (port === undefined || Number(port) > HIGHEST_PORT)
    throw new Error(
      `BAORI_POSTGRES_PUBLISH is "${published}", and the Docker proofs need a fixed host port there: set a port from 1 to ${HIGHEST_PORT}, such as 55432 or 127.0.0.1:55432, or unset it for 5432.`,
    )
  return `postgres://baori:baori@127.0.0.1:${port}/baori?sslmode=disable`
}

/** The URL for this run. A value that cannot be used ends the process with the sentence, before anything is started. */
export const postgresUrlOrStop = () => {
  try {
    return postgresUrl(process.env.BAORI_POSTGRES_PUBLISH)
  } catch (error) {
    process.stderr.write(`The Docker proofs could not start: ${error.message}\n`)
    return process.exit(1)
  }
}
