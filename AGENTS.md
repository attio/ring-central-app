# RingCentral

RingOut calls the member's device before dialing the person or company. It uses the member's
connection to the [RingCentral API](https://developers.ringcentral.com/api-reference) at
`https://platform.ringcentral.com/restapi/v1.0`. Call logging uses a separate workspace connection
so it can observe calls across the account.

## Account subscription

- The workspace connection owns one telephony session subscription and looks up extensions.
  Reconnect after granting `CallControl` or `ReadAccounts` in RingCentral's developer console.
- Verify the subscription token returned in the `Verification-Token` header on each delivery.
- Events describe one party at a time and can arrive out of order. Group by `telephonySessionId`
  and order by `sequence`. Write the activity once when the counterparty disconnects. Log late
  answers and voicemail events without writing another activity.

## Interpreting calls

- The counterparty is the party without an extension. Match that number to Attio people. Each
  party reports direction from its own perspective, so use `callDirection` for the account's view.
- Only `User`, `VirtualUser` and `DigitalUser` extensions with email addresses count as agents.
  Queues, shared lines and IVR menus must stay out of participants. An agent's email can resolve
  to an Attio workspace member.
- Existing workspaces retain `ringcentral_calls` and its attributes. Keep their slugs and types
  stable, especially `ringcentral_telephony_session_id` used to identify a call.
