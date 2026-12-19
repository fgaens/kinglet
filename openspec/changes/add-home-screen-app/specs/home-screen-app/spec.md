## Purpose

Lets the user install Kinglet as a Home Screen app on iPhone and iPad that opens quickly, says when
its host is unreachable, updates with the host and keeps no mail on the device.

## ADDED Requirements

### Requirement: Home Screen app

The web client SHALL provide a web app manifest with identifier, start URL and scope `/`,
standalone display, the name "Kinglet", a theme and background colour, and PNG icons of 192 and
512 pixels and a maskable 512-pixel icon, and SHALL provide a 180-pixel Apple touch icon. Opened
from the Home Screen, it SHALL start at the Inbox without browser controls. The status bar SHALL
stay legible in the light and dark theme. The manifest, the icons and the service worker SHALL be
served without a device session.

#### Scenario: Add to Home Screen
- **WHEN** the user opens `https://home-mac.tailnet-example.ts.net` in Safari on an iPhone and
  chooses Add to Home Screen
- **THEN** the Home Screen shows the Kinglet icon labelled "Kinglet"

#### Scenario: Open the installed app
- **WHEN** the user opens Kinglet from the Home Screen on a linked iPhone
- **THEN** it opens without Safari's address bar and shows the Inbox

#### Scenario: Dark theme
- **WHEN** the installed app shows the dark theme
- **THEN** the time and battery in the status bar are readable

### Requirement: Service worker

The web client SHALL register one service worker at `/sw.js` with scope `/` only when it runs as
an installed app on the remote address with a linked device. It SHALL NOT register one in a
browser tab, on the administrative address or in the desktop app. The worker SHALL precache the
current build's files and SHALL serve a precached file from the cache and any other build file
from the network. A page load SHALL go to the network and SHALL fall back to the cached page on a
network error, after 4 seconds, or on any answer outside 200 to 299 other than a redirect. The
worker SHALL NOT intercept the API or the RPC socket and SHALL NOT store any mail, session or API
response. The cached page SHALL carry the remote address's content security policy. The worker's
path and scope SHALL stay the same in later versions.

#### Scenario: No mail in the cache
- **WHEN** the user reads three messages in the installed app
- **THEN** the worker's caches hold only the build's page, scripts, styles, icons and manifest

#### Scenario: Route returns 502
- **WHEN** the installed app is opened while Tailscale Serve answers 502 because the host's
  server is stopped
- **THEN** the app shows "Kinglet is not reachable" from the cached page instead of the 502 page

#### Scenario: Remote access off
- **WHEN** the installed app is opened while remote access is off on the host and the listener
  answers 503
- **THEN** the app shows "Kinglet is not reachable" from the cached page

#### Scenario: Precache miss
- **WHEN** the app requests a build file that is not in the precache
- **THEN** the worker fetches it from the network

#### Scenario: Cached page policy
- **WHEN** the cached page is served after a failed load
- **THEN** it carries the same content security policy as the remote listener's page

#### Scenario: Browser tab
- **WHEN** a linked iPhone uses Kinglet in a Safari tab, or the desktop app opens a saved remote
  host
- **THEN** no service worker is registered

### Requirement: Updates and removal

The host SHALL report the build it serves to linked devices. When the installed app reconnects or
returns to the front and the host's build differs from its own, it SHALL check for a new worker,
and SHALL reload once the new worker takes over, or offer "Update ready · Reload" while compose is
open. Every later build SHALL serve `/sw.js`; a build that no longer uses the worker SHALL serve
one that deletes its caches and unregisters itself. When the device session ends, by a 401, sign-out
or revocation, the app SHALL unregister the worker and delete its caches.

#### Scenario: Host updated
- **WHEN** the host is updated while the installed app is in the background and the user returns
  to it
- **THEN** the app loads the new version without the user reinstalling it

#### Scenario: Update while writing
- **WHEN** a new version takes over while a reply is open
- **THEN** the reply stays open and the app shows "Update ready · Reload"

#### Scenario: Worker removed by a later build
- **WHEN** the host moves to a build that no longer uses the Home Screen worker
- **THEN** that build's `/sw.js` deletes the Kinglet caches and unregisters, and the app keeps
  working from the network

#### Scenario: Revoked while offline
- **WHEN** the iPhone is revoked while it has no network and the network returns
- **THEN** the app shows Link this device, and the worker and its caches are gone

### Requirement: Unreachable launch

Until the client knows whether the device is linked, the page SHALL show a "Connecting…" splash
instead of a blank screen. When the installed app's page came from the cache because the network
failed, it SHALL show "Kinglet is not reachable" at once and keep checking. Otherwise, on the
remote address, it SHALL show that screen when the device check fails or has not answered after 4
seconds. Either way the screen SHALL appear within 5 seconds of opening the app. It SHALL show the
host's name and last contact, say to check the private network, that the host is awake and that a
changed address needs a new install, offer Retry and retry by itself every 30 seconds while in
front, when the network returns and when the app returns to the front.

#### Scenario: Tailscale off
- **WHEN** the installed app is opened while Tailscale is off on the iPhone
- **THEN** it shows "Kinglet is not reachable", "Home Mac" and the last contact within 1 second

#### Scenario: Host asleep
- **WHEN** the installed app is opened while Home Mac is asleep
- **THEN** it shows the same screen within 5 seconds, and opens the Inbox by itself within 30
  seconds after Home Mac wakes

#### Scenario: Slow route
- **WHEN** the device check takes 3 seconds
- **THEN** the page shows the Kinglet logo and "Connecting…" during those 3 seconds

### Requirement: Install hint

On an iPhone or iPad, a link screen that is not running as an installed app SHALL first say to add
Kinglet to the Home Screen and link it there, worded for the browser: Share then Add to Home Screen
in Safari, the browser's Share menu in other browsers, and opening the address in Safari from a
view inside another app, which cannot add to the Home Screen. It SHALL offer **Link in this browser
instead**. The installed app SHALL show the device name form directly, with "Kinglet on iPhone" or
"Kinglet on iPad" as the default name, also for an iPad that reports a Mac browser. Each installed
app SHALL be its own device on the host.

#### Scenario: Safari on iPhone
- **WHEN** an iPhone that is not linked opens the remote address in Safari
- **THEN** the screen says to tap Share, then Add to Home Screen, and offers Link in this browser
  instead

#### Scenario: Inside another app
- **WHEN** the address is opened in a browser view inside a chat app
- **THEN** the screen says to open the address in Safari

#### Scenario: Installed app
- **WHEN** the user opens the installed app for the first time on an iPad
- **THEN** it shows Link this device with the name "Kinglet on iPad"

#### Scenario: iPhone and iPad
- **WHEN** the user links the installed app on an iPhone and on an iPad
- **THEN** the host lists two devices

### Requirement: Bound to its address

An installed app SHALL belong to the address it was added from. When the host's address changes,
the user SHALL add Kinglet again from the new address and link it again.

#### Scenario: Address renamed
- **WHEN** the host's tailnet name changes from `home-mac` to `office-mac` and the user opens the
  old Home Screen icon
- **THEN** it shows "Kinglet is not reachable" with the advice that a changed address needs a new
  install

### Requirement: Static delivery

The remote listener SHALL serve the web client's text files Brotli- or gzip-compressed when the
browser accepts it, with `Vary: Accept-Encoding`. Hashed build assets SHALL be cacheable for a year
as immutable. The page, the service worker, the manifest, the build description and the appearance
script SHALL be revalidated on every load. Settings, the assistant panel, Focus & Reply and account
setup SHALL load only when first opened. The build SHALL report the compressed size of the first
load and of each part loaded later.

#### Scenario: Compressed script
- **WHEN** Safari requests the main script with `Accept-Encoding: br, gzip`
- **THEN** the response is Brotli-compressed with `Cache-Control: public, max-age=31536000,
  immutable`

#### Scenario: No compression accepted
- **WHEN** a client requests the same script without `Accept-Encoding`
- **THEN** it receives the uncompressed file

#### Scenario: Service worker revalidated
- **WHEN** the browser requests `/sw.js`
- **THEN** the response carries `Cache-Control: no-cache`

#### Scenario: Settings on demand
- **WHEN** the installed app opens the Inbox
- **THEN** the Settings code is not downloaded until the user opens Settings
