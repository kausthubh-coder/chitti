# Sign-in and 1Password: Grok Bot and Chitti

Checked 2026-12-21. The older notes (`research-1password.md`, `research-1password-personal.md`, `research-grok-bot-dec.md`) describe Grok's September setup, a shared vault read by a service account. Grok has replaced it, so this note wins where they differ.

**Documented** means a public page or changelog entry says it. **Guess** means no page says it.

| Step | Grok Bot | Basis | Chitti before | Chitti now |
| --- | --- | --- | --- | --- |
| Connect 1Password | Once, in Connect apps. He signs in to 1Password and approves the connection. Disconnect sits on the same page. | Documented [1][2] | The token was put in the keychain by hand. No screen showed whether it worked. | Once, on the Passwords page (web and Android). He pastes a service account token, and Chitti checks it before saving it. Change vaults and Disconnect are on the same row. |
| See what bots can use | Only Login items in his Personal or Private vault. Shared vaults don't work. | Documented [1][2] | One vault named `agent`, fixed in code. A failed read looked like an empty vault. | Every vault the token can open, each with its number of logins. Not connected, not working (with the reason) and "0 logins" are three different states. |
| Allow a login | A 1Password prompt names Grok Bot and one login. The partner page draws it with Authorize and Deny. An approval lasts 30 days. | Documented [2][3] | A card with No, Once and Always per bot and login. | Same card. Always lasts until he changes it. He can answer it from the phone notification. |
| Pick between logins | 1Password suggests one login and he can search for another. | Documented [2] | A picker, but only for one use. The next sign-in asked again. | The picker also offers Always. That login is then used without asking. |
| Username and password | 1Password fills the bot's browser. The bot "doesn't need to read them". | Documented [1][4] | `sign_in` types them. The bot only points at the fields. | Same. |
| Authenticator code | 1Password fills one-time passwords from the login. | Documented [2] | Typed from the login. | Same, under the same Allow. |
| Emailed code | The bot reads it from connected mail or its own inbox. | Documented [1][4] | The bot reads it from connected Gmail. | Same. |
| Texted code | He takes over. The phone page lists "a password, two-factor code, or CAPTCHA" as reasons. No page says a bot reads texts. | Documented for takeover [5]. Guess that there is nothing else. | Take over card. | Same. |
| Passkey | A saved 1Password passkey is "not yet supported". The bot hands him the computer. The November changelog adds a passkey approval on the phone. | Documented [1][2][6]. Which passkeys the phone approval covers is a guess. | Chitti's own passkeys sign in alone. Any other passkey is a Take over card. | Same. |
| Return to the tab | A finished sign-in takeover returns to the same tab. | Documented in the changelog [6] | Same tab since #279. | Same. |
| Routines | A routine of a personal, unshared bot can fill saved site logins on its own. | Documented in the changelog [6] | Worked only if exactly one login matched and it was on Always. | Works for the login he set to Always, also when several match. |
| 1Password is missing or down | The bot asks to connect or asks again. | Documented [1] | `sign_in` failed and the job stopped. | He gets the Take over card with the reason, and the job continues after he signs in. |
| Saved cards | From Grok's own Vault, not from 1Password. They fill at checkout without asking. The bot can see the number in desktop chat. | Documented [2][4] | Not supported. | From 1Password. `fill_card` types the card he picks, and he picks it each time. The bot never sees the number. Paying needs a second answer. |

## What a service account can't do

Grok is a 1Password partner. Chitti reads 1Password through a service account, the route 1Password offers to anyone. No self-serve way for a personal agent to join 1Password for Agents was found: its page points builders to the partnerships team [7]. These limits stay.

- **No Personal or Private vault.** 1Password doesn't let a service account open them, or the default Shared vault. Logins he wants bots to use must sit in another vault [8].
- **Vaults are fixed.** They are chosen when the token is created. Changing them means a new token [8]. Permissions stay with each login's item ID, so a new token for the same vaults keeps them.
- **1Password shows no prompt.** It hands the token whatever the token may read. Chitti's own card is the only approval, and it is Chitti's code that enforces it. Anyone who gets the token can read those vaults until he deletes the service account.
- **Disconnect only forgets the token.** Deleting the service account happens on 1password.com.
- **Requests are limited.** Individual and Family accounts get 1,000 reads an hour per token and 1,000 requests a day for the whole account [9]. A sign-in step costs one read per vault plus one or two for the login.
- **Card details are partly undocumented.** 1Password's pages don't list the field ids of a Credit Card item. `cardholder`, `ccnum`, `cvv` and `expiry` come from the source of [Steampipe's 1Password plugin](https://github.com/turbot/steampipe-plugin-onepassword/blob/main/onepassword/table_onepassword_item_credit_card.go). The month format (`YYYYMM` or `YYYY/MM`) is documented for custom fields [10]. That `op item list` gives a masked card number is a guess. Without it, his card shows only the title.
- **No passkeys.** The CLI can't export a passkey or sign in with one (`research-passkeys.md`).
- **Saving goes to one vault.** Add a login writes to the first vault by name, and needs Write items on it.

## Sources

1. [Grok Bot: computer and apps](https://docs.grok.com/grok-bot/computer-and-apps), undated
2. [1Password: use 1Password with Grok Bot](https://support.1password.com/1password-grok-bot/), 2026-11-04
3. [1Password partner page for Grok Bot](https://1password.com/partners/spacexsi-grokbot), undated. Its pictures are drawings, not screenshots.
4. [Grok Bot: Vault](https://docs.grok.com/grok-bot/vault), undated
5. [Grok Bot: mobile](https://docs.grok.com/grok-bot/mobile), undated
6. [Grok Bot changelog](https://grok.com/product/bot/changelog). The entries for November and December 3 come from `research-grok-bot-dec.md`. The page now shows only December 4 onward.
7. [1Password personal agent integrations](https://1password.com/personal-ai-agent-integrations), undated
8. [1Password service accounts](https://www.1password.dev/service-accounts/get-started), undated
9. [1Password service account rate limits](https://www.1password.dev/service-accounts/rate-limits), undated
10. [1Password CLI item fields](https://www.1password.dev/cli/item-fields/), undated
