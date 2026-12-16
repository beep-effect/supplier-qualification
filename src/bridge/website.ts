/**
 * Browser boundary for the private purchasing exercise. A request cannot supply a host,
 * credentials for another service, account identity, or a confirmed catalog.
 *
 * @packageDocumentation
 */

import * as A from "effect/Array"
import * as Effect from "effect/Effect"
import * as O from "effect/Option"
import * as S from "effect/Schema"
import * as Str from "effect/String"
import * as Digest from "effect/crypto/Digest"

const prefix = "/purchasing/"
const service = "https://purchasing.internal"
const sessionHeader = "X-Purchasing-Session"
const principalHeader = "X-Purchasing-Principal"

/**
 * A protected read keeps the saved exercise available to its original member.
 *
 * @category constants
 */
export const savedSampleSignIn = "Sign in again to open this saved sample."

const isMember = (cookie: O.Option<string>) => O.exists(cookie, Str.startsWith("m."))

// Count every occurrence, including malformed values beside a valid one.
const exerciseCookie = (parts: ReadonlyArray<string>) => (name: RegExp) => {
  const values = A.flatMap(parts, (part) =>
    Str.match(part, name).pipe(
      O.flatMap((match) => A.get(match, 1)),
      O.toArray
    )
  )
  return { value: A.head(values), duplicate: A.length(values) > 1 }
}

// The first UUID names the exercise. Only the service knows whether the second UUID authenticates it.
const selectionOf = (cookie: O.Option<string>) =>
  O.match(O.filter(cookie, Str.startsWith("m.")), { onSome: Str.slice(2, 38), onNone: () => "none" })

const sessionOf = (request: Request) => {
  const read = exerciseCookie(A.flatMap(O.toArray(O.fromNullishOr(request.headers.get("cookie"))), Str.split(";")))
  const primary = read(/^\s*__Secure-purchase=(.*)$/u)
  const guest = read(/^\s*__Secure-purchase-guest=(.*)$/u)
  const saved = O.filter(primary.value, (value) => /^[gm]\.[0-9a-f-]{36}\.[0-9a-f-]{36}$/u.test(value))
  const choice = O.filter(guest.value, (value) =>
    /^(?:none|[0-9a-f-]{36})\.g\.[0-9a-f-]{36}\.[0-9a-f-]{36}$/u.test(value)
  )
  const invalid =
    primary.duplicate ||
    guest.duplicate ||
    O.isSome(primary.value) !== O.isSome(saved) ||
    O.isSome(guest.value) !== O.isSome(choice)
  const selection = selectionOf(saved)
  const active = O.filter(choice, (value) => !isMember(saved) || Str.startsWith(value, selection + "."))
  const cookie = O.match(active, {
    onNone: () => saved,
    onSome: (value) => O.some(Str.replace(value, /^[^.]+\./u, ""))
  })
  return { cookie, invalid, selection, usesGuest: O.isSome(active) }
}

/**
 * A guest response can replace only the exercise that was selected when its request started.
 * Keep it in a separate HttpOnly cookie so even a late response cannot overwrite a newer member
 * credential. The selection stays on the website and never accompanies the guest service request.
 *
 * @category constructors
 */
export const purchasingResponse = (request: Request) => (response: Response) => {
  const issued = O.fromNullishOr(response.headers.get("set-cookie"))
  if (O.isNone(issued)) return response
  const { selection, usesGuest } = sessionOf(request)
  const opening = Str.startsWith(issued.value, "__Secure-purchase=g.")
  const clearing = usesGuest && Str.startsWith(issued.value, "__Secure-purchase=;")
  if (!opening && !clearing) return response
  const replacement = opening ? "__Secure-purchase-guest=" + selection + "." : "__Secure-purchase-guest="
  const scoped = new Response(response.body, response)
  scoped.headers.set("Set-Cookie", Str.replace(issued.value, /^__Secure-purchase=/u, replacement))
  return scoped
}
const api = (path: string) => Str.startsWith(path, prefix + "api/")
const choosingGuest = (request: Request) =>
  request.method === "POST" && new URL(request.url).pathname === prefix + "api/guest"

/**
 * Data from a confirmed import always requires the member who opened that exercise.
 *
 * @category predicates
 */
export const needsPurchasingMember = (request: Request) =>
  !choosingGuest(request) && api(new URL(request.url).pathname) && isMember(sessionOf(request).cookie)

/**
 * The session lookup supplies both identifiers. Only their joint digest is bound to the session.
 *
 * @category models
 */
export interface PurchasingMember {
  readonly organizationId: string
  readonly memberId: string
}

const encode = S.encodeUnknownEffect(S.fromJsonString(S.Json))
const encoder = new TextEncoder()
const principal = Effect.fnUntraced(function* (
  actor: PurchasingMember
): Effect.fn.Return<string, S.SchemaError, Digest.Digest> {
  const digest = yield* Digest.Digest
  const identity = yield* encode([actor.organizationId, actor.memberId])
  return yield* digest.digestHex(Digest.sha256, encoder.encode(identity))
})

/**
 * Accept same-origin JSON writes, including requests to open saved items.
 *
 * @category predicates
 */
export const purchasingWrite = (request: Request) =>
  request.method === "POST" &&
  request.headers.get("origin") === new URL(request.url).origin &&
  (!request.headers.has("sec-fetch-site") || request.headers.get("sec-fetch-site") === "same-origin") &&
  O.exists(O.fromNullishOr(request.headers.get("content-type")), (value) =>
    /^\s*application\/json\s*(?:;|$)/iu.test(value)
  )

const deny = (status: number) => (message: string) =>
  Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } })

const reads = ["/api/desk", "/api/contract", "/api/knowledge", "/api/knowledge/stream"]
const liveActions = ["/api/lineage/ask", "/api/knowledge/ingest", "/api/live/purchase"]
const writes = [
  ...liveActions,
  "/api/demo/session",
  "/api/demo/example",
  "/api/demo/new",
  "/api/knowledge/interpret",
  "/api/knowledge/draft/preview",
  "/api/knowledge/draft/approve",
  "/api/knowledge/draft/install",
  "/api/knowledge/mark",
  "/api/knowledge/review",
  "/api/knowledge/install",
  "/api/preview",
  "/api/install",
  "/api/documents",
  "/api/reviews",
  "/api/buyer",
  "/api/create",
  "/api/grant",
  "/api/revoke"
]
const missing = () => deny(404)("Unknown purchasing page.")

// A visitor can leave a saved exercise, but cannot turn its credentials into a guest read.
// Only a successful response can select a separate fictional exercise.
const fictionalExample = (request: Request) => {
  if (!purchasingWrite(request) || request.headers.get("X-Purchasing-Client") !== "desk")
    return deny(403)("Start the example from Purchasing.")
  const { cookie, invalid } = sessionOf(request)
  if (invalid) return deny(400)("Use a single exercise session.")
  if (O.isSome(cookie) && !isMember(cookie)) return deny(409)("The exercise changed. Refresh the page to open it.")
  return new Request(service + "/api/desk", { redirect: "manual", signal: request.signal })
}

interface Target {
  readonly request: Request
  readonly path: string
}

interface ApiTarget extends Target {
  readonly member: O.Option<PurchasingMember>
}

const validRead = ({ request, path }: Target) => {
  if (request.headers.has("origin") && request.headers.get("origin") !== new URL(request.url).origin) return false
  if (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin") return false
  return path === "/api/knowledge/stream" || request.headers.get("X-Purchasing-Client") === "desk"
}

const approvedRoute = ({ request, path }: Target) =>
  request.method === "POST" ? A.contains(writes, path) : request.method === "GET" && A.contains(reads, path)

const writeHeaders = ({ request, path, headers }: Target & { readonly headers: Headers }) => {
  headers.set("Content-Type", "application/json")
  if (request.headers.get("X-Purchasing-Mode") !== "live" || !A.contains(liveActions, path)) return
  headers.set("X-Purchasing-Mode", "live")
  const grant = O.filter(O.fromNullishOr(request.headers.get("X-Order-Grant")), Str.isNonEmpty)
  if (path === "/api/live/purchase" && O.isSome(grant)) headers.set("X-Order-Grant", grant.value)
}

const sessionHeaders = Effect.fnUntraced(function* ({
  request,
  member
}: ApiTarget): Effect.fn.Return<Headers | Response, S.SchemaError, Digest.Digest> {
  const { cookie, invalid } = sessionOf(request)
  if (invalid) return deny(400)("Use a single exercise session.")
  const headers = new Headers()
  if (O.isSome(cookie)) headers.set(sessionHeader, cookie.value)
  if (!isMember(cookie)) return headers
  if (O.isNone(member)) return deny(401)(savedSampleSignIn)
  const identity = yield* principal(member.value)
  headers.set(principalHeader, identity)
  return headers
})

const apiHeaders = Effect.fnUntraced(function* (
  target: ApiTarget
): Effect.fn.Return<Headers | Response, S.SchemaError, Digest.Digest> {
  if (!approvedRoute(target)) return missing()
  const write = target.request.method === "POST"
  const allowed = write ? purchasingWrite(target.request) : validRead(target)
  if (!allowed) return deny(403)("Open Purchasing from the same website.")
  const headers = yield* sessionHeaders(target)
  if (headers instanceof Response) return headers
  if (write) writeHeaders({ ...target, headers })
  return headers
})

const assetHeaders = ({ request, path }: Target) =>
  request.method === "GET" && (path === "/" || /^\/[a-z0-9.-]+\.(?:js|css|woff2|svg)$/u.test(path))
    ? new Headers()
    : missing()

/**
 * Construct a new request for a known service route. Strip site cookies, authorization,
 * client identity and all internal headers. A role grant only travels with a live purchase.
 *
 * @category constructors
 */
export const purchasingRequest = Effect.fnUntraced(function* ({
  request,
  member
}: {
  readonly request: Request
  readonly member?: PurchasingMember | undefined
}): Effect.fn.Return<Request | Response, S.SchemaError, Digest.Digest> {
  const url = new URL(request.url)
  if (Str.isNonEmpty(url.search) || !Str.startsWith(url.pathname, prefix)) return missing()
  if (choosingGuest(request)) return fictionalExample(request)
  const path = Str.slice(url.pathname, prefix.length - 1)
  const headers = api(url.pathname)
    ? yield* apiHeaders({ request, path, member: O.fromNullishOr(member) })
    : assetHeaders({ request, path })
  if (headers instanceof Response) return headers
  const stream = O.match(O.fromNullishOr(request.body), {
    onNone: () => ({}),
    onSome: (body) => ({ body, duplex: "half" as const })
  })
  return new Request(service + path, {
    method: request.method,
    headers,
    ...stream,
    signal: request.signal,
    redirect: "manual"
  })
})

/**
 * Only the website can construct this launch from a current membership and a checked catalog read.
 *
 * @category constructors
 */
export const confirmedPurchasingRequest = Effect.fnUntraced(function* ({
  member,
  read
}: {
  readonly member: PurchasingMember
  readonly read: {
    readonly importId: string
    readonly batchId: string
    readonly organizationId: string
    readonly items: ReadonlyArray<unknown>
    readonly at: string
  }
}): Effect.fn.Return<Request, S.SchemaError, Digest.Digest> {
  const scope = { organizationId: member.organizationId, importId: read.importId, batchId: read.batchId }
  const identity = yield* principal(member)
  const body = yield* encode({ scope, confirmed: read })
  return new Request(service + "/internal/confirmed", {
    method: "POST",
    headers: { "Content-Type": "application/json", [principalHeader]: identity },
    body,
    redirect: "manual"
  })
})
