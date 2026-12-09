# Side Chat

Ask quick questions about the current conversation in the activity panel, without interrupting the agent while it works.

## How it works

- Side Chat opens as an activity-panel tab (and a page-header button) in conversation and project chats.
- Each question reads the text of the active conversation through `ctx.conversation.getMessages()`: user messages, agent replies, compaction summaries and the names of tools the agent used. By default it reads the last 10 user turns; the settings menu offers 3, 10, 30 or the whole conversation. Long messages are clipped and the oldest turns are dropped to stay within a fixed character budget.
- The answer comes from `ctx.ai.stream()` with the model chosen in the input box (or the user's default model). The request carries no tools, and nothing is written to the main conversation. Replies are rendered with the same Markdown renderer as the chat area.
- "Put in the main input box" only fills the input bar through `ctx.conversation.insertText()`; the user decides whether to send.
- Threads are stored per conversation in the plugin's private storage (`threads.json`, newest 50 threads, last 100 messages each). Settings live in `settings.json`.

## Limits

- Side Chat cannot see tool inputs or results, file contents or command output, so answers rely on what the agent said.
- It does not share the main conversation's prompt cache; each question sends the transcript excerpt again and uses the chosen model's quota.

## Permissions

| Permission | Used for |
| --- | --- |
| `ui.slot.activity-tab` | The Side Chat panel |
| `ui.slot.header-action` | The header button that opens the panel |
| `agent.session.read` | Reading the active conversation and whether the agent is running |
| `agent.session.write` | Putting an answer into the main input box |
| `ai.complete` | Asking the chosen model |
| `storage.read` / `storage.write` | Keeping threads and settings |

If storage is not granted, threads are kept for the current session only.

## Requirements

Vetta Desktop 0.6.46 or later. Replies use the host's chat Markdown renderer (`Markdown` from `@vetta-org/theme-ui/plugin-ui`), which earlier versions do not provide.

## Development

```bash
npm install
npm run check
npm test
npm run build
```
