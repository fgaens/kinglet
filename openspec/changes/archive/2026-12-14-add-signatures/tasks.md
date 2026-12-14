## 1. Contracts

- [x] 1.1 `signatures.ts`: limit, `signatureBlock`, `signedText`, `swapSignature`
- [x] 1.2 `Account.signature`, RPC `accounts.setSignature`

## 2. Server

- [x] 2.1 Migration `0017_account_signature`; `MailStore` reads and writes it
- [x] 2.2 `MailAccounts.setSignature`, RPC handler
- [x] 2.3 `send_email` adds the block; reply draft prompt line

## 3. Web

- [x] 3.1 Signature editor in the Accounts section
- [x] 3.2 Composer entry points add the block; caret above it
- [x] 3.3 From switch swaps the block

## 4. Tests

- [x] 4.1 Contracts: block, placement, swap
- [x] 4.2 Server: set/clear/limit, `send_email`, prompt line
- [x] 4.3 Web: editor, row, composer text, From switch
