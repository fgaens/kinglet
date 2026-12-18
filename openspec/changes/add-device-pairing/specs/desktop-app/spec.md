## ADDED Requirements

### Requirement: Connect to an existing host

The desktop app SHALL let the user connect to a Kinglet host on another computer by its HTTPS
address instead of running a local server. When no local profile exists, the first launch SHALL
ask whether to set up Kinglet on this Mac or connect to an existing host, before it starts any
server. The Kinglet menu SHALL offer **Connect to Existing Host…** at any time, except while Run
in Background is on, when it SHALL say to turn that off first. While connected to a remote host
the app SHALL NOT start, attach to or stop a local server. It SHALL load the host's own web
client, which pairs the Mac like any browser. Its window SHALL NOT send requests to `localhost`,
any name ending in `.localhost`, any `127.0.0.0/8` address, `[::1]`, `0.0.0.0` or `[::]`.
Navigation to other addresses SHALL open in the default browser. The app SHALL allow
notifications for the host's address. If the host cannot be reached, the app SHALL show the last
successful contact and offer Retry and **Use This Mac**. It SHALL NOT start a local server unless
the user chooses **Use This Mac**.

#### Scenario: First launch on a second Mac
- **WHEN** the user opens Kinglet on a Mac without a local profile and chooses to connect to
  `https://home-mac.tailnet-example.ts.net`
- **THEN** no local server starts, no profile is created and the window shows the link screen
  for that host

#### Scenario: Existing local user
- **WHEN** the user opens Kinglet on a Mac that has a local profile
- **THEN** the app starts or attaches as before, without asking

#### Scenario: Switch from this Mac
- **WHEN** the app-owned server runs and the user connects to the saved host
- **THEN** the local server stops, the local profile stays on disk and the window shows the
  remote host

#### Scenario: Background operation on
- **WHEN** Run in Background is on and the user opens the Kinglet menu
- **THEN** **Connect to Existing Host…** is disabled and says to turn off background operation
  first

#### Scenario: Host unreachable
- **WHEN** the saved host does not answer
- **THEN** the app shows when it last reached the host and offers Retry and Use This Mac,
  without starting a local server

#### Scenario: Local servers unreachable
- **WHEN** the remote web client requests `http://127.0.0.2:4870`, `http://app.localhost:4870`
  or `http://[::]:4870`
- **THEN** each request is blocked

### Requirement: Saved host

The desktop app SHALL remember one remote host: its address, its environment identifier and its
name. It SHALL keep that host's cookies and storage apart from this Mac's. On launch it SHALL
reopen the remote host or this Mac, whichever was used last. After it connects, it SHALL check
the host's environment identifier against the saved one. On a mismatch at the saved address it
SHALL stop using that address and say that a different Kinglet host answers there. Connecting to
a new address that reports the saved environment identifier SHALL update the saved address.
Connecting to a different host SHALL ask to replace the saved one. The Kinglet menu SHALL show
the saved host and **This Mac**, and offer **Forget**. Forget SHALL sign the device out from the
host's page when the host is reachable, and SHALL delete the host's stored cookies and data
either way.

#### Scenario: Reopen
- **WHEN** the user quits while connected to `Home Mac` and opens Kinglet again
- **THEN** the app opens `Home Mac` signed in, without starting a local server

#### Scenario: Different host at the address
- **WHEN** the saved address now serves a host with another environment identifier
- **THEN** the app shows that a different host answers there and does not show its mail

#### Scenario: Address changed
- **WHEN** `Home Mac` moves to `https://home-mac.tailnet-example.ts.net:8443` and the user
  connects and pairs there
- **THEN** the saved host keeps its name and environment identifier with the new address

#### Scenario: Forget
- **WHEN** the user forgets `Home Mac` while it is reachable
- **THEN** the device disappears from the host's Devices list and the Mac keeps no cookie for
  that address
