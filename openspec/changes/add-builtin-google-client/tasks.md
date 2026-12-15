## 1. Server

- [x] 1.1 Built-in Google client constants that the build replaces, empty in a build from source
- [x] 1.2 `OAuthClients` resolves Google as environment, saved client, built-in client, none
- [x] 1.3 Tests: built-in client is used for sign-in, replaced by a saved client and back after clear

## 2. Web

- [x] 2.1 Settings shows "Use your own" for a built-in Google client, with an empty client id field
- [x] 2.2 Clear confirmation text holds with and without a built-in client
- [x] 2.3 Test: built-in Google row offers "Use your own" and no Change or Clear

## 3. Desktop

- [x] 3.1 Build reads the two build variables, refuses one without the other and defines the constants
- [x] 3.2 Release workflow passes the `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` secrets to the build
- [x] 3.3 Test: the defined values end up in the bundled server module

## 4. Docs and verification

- [x] 4.1 README: built-in client, own client, release secrets
- [x] 4.2 Typecheck, lint, tests; build with fictional values and check the server bundle
- [ ] 4.3 Manual smoke: release build with the real client signs in to Gmail
