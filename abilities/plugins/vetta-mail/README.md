# Mail

Read, search and answer email in Vetta over IMAP and SMTP. The model can read mail and write drafts. It has no tool that sends: a draft goes out when the user clicks Send on it.

## Connecting

| Mailbox | What to paste | Where it is made |
| --- | --- | --- |
| Gmail, Google Workspace | App password | https://myaccount.google.com/apppasswords (2-Step Verification must be on) |
| QQ, Foxmail | Authorization code | QQ Mail on the web, settings, IMAP/SMTP service |
| 163, 126, yeah.net | Authorization code | Web mailbox, Settings, POP3/SMTP/IMAP |
| Tencent Exmail | Client password | Exmail on the web, settings |
| iCloud | App-specific password | https://account.apple.com |
| Yahoo, Fastmail | App password | Account security settings |
| Other | Mailbox password | Enter the IMAP and SMTP servers by hand |

Outlook.com, Hotmail and Microsoft 365 only accept OAuth and are not supported. Google and Microsoft OAuth are left out on purpose: they need a registered, reviewed application and a server that holds its secret.

- **Sign-in refused:** the normal login password was used, or the account password was changed, which revokes app passwords. Create a new one and connect the same address again.
- **Server cannot be reached:** the service connects directly first, then through the proxy Vetta runs with. A proxy that exists only as a system setting is not visible to it; enter it under "Server and proxy settings", for example `socks5://127.0.0.1:7890`.

## How it works

```text
plugin (renderer)  --loopback HTTP, bearer token-->  mail-service.cjs  --TLS-->  IMAP / SMTP
```

- `service/` is a small Node program bundled into one file. Vetta runs it with its own Node (`host-node`), so nothing has to be installed.
- Passwords are stored with `ctx.secrets` and handed to the service over loopback. The service keeps them in memory only and exits when Vetta does.
- `accounts.json` and `drafts.json` in the plugin's storage contain no passwords.
- One connection per account waits on the inbox (IDLE, plus a check every two minutes). A second one, closed after a minute without use, serves searches and reads. Mailboxes are opened read-only, so nothing is marked as read.
- HTML mail is sanitized (DOMPurify), given a policy that forbids scripts and network access, and shown in a frame that cannot run scripts. Images from the internet load only after the user asks for them; inline images are embedded by the service. The model gets plain text only.
- Sending names the draft revision the user was looking at. If the draft changed since, or is already going out, it is refused.

**Limit of the Send guarantee.** It covers the tools this plugin gives the model. An agent that can run arbitrary commands as the same user can reach anything that user can, including this service's local token.

## Development

```bash
npm install && npm --prefix service ci --ignore-scripts
npm run check && npm test && npm run build
npm run build:service                    # after changing service/: rebuild the bundle and pin its SHA-256
node scripts/build-service.mjs --check   # fail if the committed bundle does not match the source
```

`service/mail-service.cjs` is committed because `plugin.json` pins its exact bytes. Never edit it or the digest by hand.

### Testing the mail service

The service tests run the built bundle against a real server and are skipped when none is listening:

```bash
docker run -d --rm --name vetta-mail-test -p 127.0.0.1:3025:3025 -p 127.0.0.1:3465:3465 -p 127.0.0.1:3993:3993 \
  -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=me:app-pass@example.com,friend:pw2@example.com -Dgreenmail.users.login=email' \
  greenmail/standalone:2.1.3
npm run test:service
docker rm -f vetta-mail-test
```

Restart the container before running them again: they expect an empty mailbox.
