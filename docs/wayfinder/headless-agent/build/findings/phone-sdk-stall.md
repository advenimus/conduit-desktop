# Findings: the Appwrite SDK stalls on a cabled phone

Follow-up to the first "odd thing" in [086-push-on-ios.md](086-push-on-ios.md): on the owner's iPhone 18 Pro, the Debug build "Conduit Dev" talking to this Mac's local Appwrite had `Account.createJWT()`, sign-in and other SDK calls wait 30 s and fail with `AsyncHTTPClient.HTTPClientError.deadlineExceeded`, while the same requests over URLSession answered in milliseconds. It broke sign-in and pairing on the phone. Measured on 2026-12-08 with a throwaway in-app probe read back through `devicectl`, against the local stack and a plain Node server on this Mac. Production was never contacted.

## Short answer

| Question | Answer |
|---|---|
| Cause | The Appwrite SDK's HTTP client (AsyncHTTPClient 1.36.2, on Network.framework through NIOTransportServices) ends every request that has a body with a **zero-length write**. On the phone's cable link to the Mac (`anpi0`), Network.framework **never completes a zero-length plain-TCP send**, and every later send on that connection waits behind it. So the first request on a connection works and the next one on the same kept-alive connection is never sent: 30 s, `deadlineExceeded` (verified, phone) |
| Why the cable link | While the phone is cabled to the Mac, the Debug endpoint's Bonjour name `<LocalHostName>.local` resolves to the cable link's link-local address, not to Wi-Fi (verified: the server saw `fe80::...%anri2`, the phone's path said `interface: anpi0`) |
| Does the App Store app hit it? | **No.** Release only ever talks HTTPS and WSS (`https://appwrite.cloudwise.ca/v1`, relay `wss://.../v1/relay`; checked every URL the app and its extensions build). Over TLS the same empty send completes at once, on the cable link and on Wi-Fi (verified, phone, local stack over Traefik 8445). Cellular was not tried (it cannot reach this Mac); TLS sits above TCP, so the empty write never becomes a TCP send there either (assumed) |
| Fix | Debug device builds now reach the local stack at the Mac's LAN address instead of the Bonjour name (`scripts/dev-server-url.sh` in the iOS repo). The simulator keeps the Bonjour name. No dependency is patched |

## Evidence (phone, Debug build, `devicectl` launch, no owner steps)

- **Alternation.** The SDK's `createJWT` on a client set up like `AppwriteBackend`: call 0 ok (19 ms), 1 fails (30 s), 2 ok, 3 fails, 4 ok after 2 s idle, 5 fails after 10 s idle, 6 ok after 30 s idle. A failure closes the connection, so the next call opens a fresh one; AsyncHTTPClient's 60 s idle timeout explains the 086 "after 65 s it works". A bare AsyncHTTPClient POST with the SDK's configuration and trace logging showed the same: "Request was scheduled on connection" on the reused connection, then nothing until the deadline.
- **The bytes never leave the phone.** Against a plain Node keep-alive server on the Mac, the first request arrived (618 bytes) and the second never did; the server only saw the client's FIN 30 s later. URLSession on the same path reused one connection for 4 requests in 1 to 2 ms each.
- **Network.framework alone reproduces it.** A raw `NWConnection` that sends a request and then `send(content: Data())`: on `anpi0` the empty send's completion never fires (it errors with "Socket is not connected" only when the connection is cancelled) and later requests get no answer; over Wi-Fi (`en0`) the same sequence works. The same raw sequence without the empty send works on `anpi0`, and so does a raw NIOTransportServices channel without it.
- **GETs never stall.** A request without a body sends no empty end write (`account.get` back to back was always fine); POST, PATCH and DELETE with a JSON body do (sign-in, `createJWT`, every `api` function call).
- **TLS is unaffected.** Raw `NWConnection` with TLS and an empty send, AsyncHTTPClient and the SDK over `https://<Mac>:8445` (local Traefik, self-signed, verification off): every request reused the connection and answered in 3 to 22 ms on both `anpi0` and Wi-Fi.
- **The Mac and the simulator do not show it**: their traffic to the Mac's own address goes through the Mac's network stack, where the empty send completes.

## Upstream behaviour, for any future plain-TCP use

- NIOHTTP1's request encoder carries the end-of-request promise on a zero-length buffer when the body has a content length (`writeTrailers`, `case (false, .some)`). AsyncHTTPClient always passes a promise for the request end, so every request with a body produces one empty write.
- NIOTransportServices documents that "zero byte TCP writes lead to stalled connections" in Network.framework and ships `NIOFilterEmptyWritesHandler` for it, but does not install it; AsyncHTTPClient does not either (checked in 1.36.2, the pin, and in its main branch at 1.37.1; NIOTransportServices main also passes empty writes to `NWConnection.send`).
- `NIOFilterEmptyWritesHandler` cannot simply be added in AsyncHTTPClient's channel initializer: NIOTransportServices completes the connect promise before it fires `channelActive`, AsyncHTTPClient writes the first request from that promise, and the handler traps on a write before `channelActive` (seen in a package test).
- So any app code that uses AsyncHTTPClient, or NIOTransportServices with NIOHTTP1, over **plain TCP** on Network.framework can hit this on some links. Use TLS, or drop zero-length writes before the channel (a handler that completes a dropped write's promise with the write before it keeps promise order). A local patch of AsyncHTTPClient that does the latter was built and proven on the phone, then not kept: the shipped app only uses TLS. Worth an upstream issue at AsyncHTTPClient.

## The dev-build fix

- `scripts/dev-server-url.sh` (iOS repo) prints the Debug endpoint: for `iphoneos` the IPv4 address of the Mac's default-route interface when it is an `en*` interface, otherwise and for the simulator `http://<LocalHostName>.local:8085/v1`. The "Debug dev server settings" phase writes it into `ConduitDevServerURL`; the relay and Realtime addresses follow the endpoint.
- TLS to the local Traefik (port 8445) was the other choice and was dropped: its certificate is self-signed, so the phone would need a trusted profile installed by hand, or the app would need code that trusts any certificate in Debug for URLSession (relay socket, revoke) as well as the SDK.
- Cost: the address is captured at build time, so if the Mac's address changes, rebuild or set Settings > Dev Server. ATS allows plain http to the LAN address under the existing `NSAllowsLocalNetworking` (URLSession worked).
- The push-spike branch keeps the build phase in `scripts/debug-dev-server-plist.sh`; it calls the same script there.

## Proof after the fix (phone, stock AsyncHTTPClient)

- SDK `createJWT` back to back and after 2 s and 10 s idle: 7 of 7 ok in 13 to 33 ms (first call 422 ms with connection setup). `account.get`: 7 of 7. URLSession POST to the LAN address: 7 of 7.
- The app's own `AppwriteBackend`, each round sign-in, two `createJWT`, sign-out (28 requests with a body on kept-alive connections): 7 of 7 rounds ok in 95 to 118 ms.
- Sign-in through `AuthService.signIn` (as the sign-in screen does): first attempt ok.
- Pairing with a real desktop host (the 086 `bring-up.sh`, live harness from the integration checkout) through the pairing sheet's own JWT source (`PairingStarter.jwtSource` on the SDK client): JWT in 11 ms, relay socket `ws://<LAN address>:8085/v1/relay/link?...`, codes compared and paired about 1 s after the phone started.
- The exact 086 series on the app's own client (`createJWT` after 0, 0, 2, 10, 30 and 65 s idle), which failed four times out of six before: 6 of 6 ok in 8 to 32 ms.
