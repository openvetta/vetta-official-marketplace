# Google Drive

Search and read Google Drive from Vetta, and create new documents and sheets there. Every user brings their own Google credentials: Vetta runs no Google app, no server and no shared quota.

> **Early version.** Signing in and uploading have been tested against a double, not yet against a real Google account, see "To confirm with a real account".

## Setting up

1. Open Google Drive in the Vetta sidebar and click "Open Google". This is Google's [Personal mode](https://support.google.com/cloud/answer/15544987#personal-mode-onboarding) page with everything preselected: it creates a project, switches on the Workspace APIs and creates a **Desktop app** client. Agree, click Continue, then **Download JSON**.
2. Choose that file in Vetta. It can be deleted afterwards.
3. Sign in with the same Google account and leave every permission ticked.

Personal mode needs no review, shows no "unverified app" warning and does not expire after seven days. It works only for the account that created it.

| Problem | Cause |
| --- | --- |
| `client_user_mismatch` in the browser | Another Google account was chosen. Use the one that created the credentials. |
| No permission to create a project | The organization forbids it. Use a personal account or ask the administrator. |
| Only files made by Vetta appear | The permission to view files was unticked while signing in. Sign in again. |
| "Service is not switched on" | Enable Google Drive API and Google Sheets API in the project. |

## How it works

- Vetta's host runs the sign-in (`providers.oauth`, `ctx.connections`): browser, PKCE, loopback callback, renewal. Client secret and tokens are stored encrypted. The plugin reads the secret once, from the chosen file, and hands it over.
- Scopes: `drive.readonly` to see files, `drive.file` to create new ones. Existing files cannot be changed even by mistake.
- Tools: `drive_files`, `drive_read`, `drive_download`, `drive_create`.

### To confirm with a real account

1. A Personal mode desktop client is accepted by the Drive and Sheets REST APIs with these two scopes.
2. Uploads as `multipart/form-data`. The guide describes `multipart/related`, which the host cannot send.

## Development

```bash
npm install
npm run check && npm test && npm run build
```
