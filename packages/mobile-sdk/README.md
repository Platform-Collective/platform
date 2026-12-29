# Mobile SDK

Class IDs, document types and small helpers of platform plugins for clients that cannot use the web UI packages, such as the mobile app.

The original plugin packages (`@hcengineering/chunter`, `@hcengineering/contact`, …) depend on `@hcengineering/ui` and Svelte. This package repeats the parts a client needs and depends only on `@hcengineering/core` and `@hcengineering/platform`.

## What is inside

| Module         | Mirrors                       | Contents                                                                     |
| -------------- | ----------------------------- | ---------------------------------------------------------------------------- |
| `chunter`      | `@hcengineering/chunter`      | Channels, direct messages, chat and thread messages, chat notification types |
| `activity`     | `@hcengineering/activity`     | Activity messages, reactions, saved messages                                 |
| `contact`      | `@hcengineering/contact`      | Persons, employees, person spaces, social identities, avatars                |
| `attachment`   | `@hcengineering/attachment`   | Attachments, saved attachments                                               |
| `notification` | `@hcengineering/notification` | Inbox notifications, notification contexts, types, providers and settings    |
| `preference`   | `@hcengineering/preference`   | Base preference type                                                         |
| `names`        | `@hcengineering/contact`      | Person name helpers (`formatName`, `getFirstName`, …)                        |
| `i18n`         | `@hcengineering/platform`     | `addStringsBundle`: registers the exported translations in the platform     |

## Usage

```ts
import { connect } from '@hcengineering/api-client'
import { chunter, type ChatMessage } from '@platformcollective/mobile-sdk'

const client = await connect(url, { token, workspace })
const messages = await client.findAll<ChatMessage>(chunter.class.ChatMessage, { attachedTo: channelId })
```

## Translations

Inbox notifications and activity messages store translation keys (for example `notification:string:NoNotifications`), not texts. The web client resolves them from the plugins' translation files. This package exports the same files, so a client shows the same texts:

- `lang/<language>.json` for every language of the web client (`cs`, `de`, `en`, `es`, `fr`, `it`, `ja`, `ko`, `pl`, `pt`, `pt-br`, `ru`, `tr`, `zh`): translations of all plugins, keyed by plugin id.
- `lang/plugins.json`: the list of plugin ids.

```ts
import { translate } from '@hcengineering/platform'
import { addStringsBundle } from '@platformcollective/mobile-sdk'
import plugins from '@platformcollective/mobile-sdk/lang/plugins.json'

addStringsBundle(plugins, async (language) => {
  switch (language) {
    case 'ru':
      return (await import('@platformcollective/mobile-sdk/lang/ru.json')).default
    case 'fr':
      return (await import('@platformcollective/mobile-sdk/lang/fr.json')).default
    // … other languages the app ships
    default:
      return (await import('@platformcollective/mobile-sdk/lang/en.json')).default
  }
})

const text = await translate(notification.title, notification.intlParams ?? {}, 'ru')
```

Things to handle in the client:

- **Language codes.** Pass exactly the codes of the bundles to `translate`: reduce a device locale such as `ru-RU` to `ru` (but `pt-BR` to `pt-br`), and use `en` for any other language. For an unknown code the platform logs an error and uses English.
- **Missing texts.** A text missing in a language is shown in English.
- **Unresolved keys.** `translate` returns the key itself when it has no text for it (the server is newer than the client) or when a parameter of the message is missing. Check for that and show a neutral fallback.

The files are generated from `plugins/*-assets/lang` (plus `core`, `platform`, `presentation` and `ui`) by `scripts/export-lang.js` as the first step of the build. They are build output and are not committed. Every package the translations come from is a `devDependency`, so Rush rebuilds this package when one of them changes; the script fails if one is not declared.

To add a language, add it to `LANGUAGES` in `scripts/export-lang.js`.

## Keeping it in sync

The SDK must match the plugins it mirrors. Two tests guard this, so run them after changing a plugin:

- `src/__tests__/ids.test.ts` compares every identifier with the original plugin.
- `src/__tests__/types.test.ts` is checked by the compiler: it fails to build when a mirrored type no longer matches the original.

When you add a field to a mirrored document type in a plugin, add it here too. To expose a new class, add its interface and identifier to the module and a line to both tests.

Rules for this package:

- No dependencies on packages that depend on `@hcengineering/ui`, except as `devDependencies` (for the tests and the translations). They are not installed with the published package.
- No Node.js APIs outside tests: the package runs in React Native. `src/__tests__/runtime.test.ts` enforces this.
- Data only: identifiers, types and pure functions.

## License

EPL-2.0
