# Log in with Meta: how to switch it on

The game can show real Meta usernames and save what everybody unlocked. For that it needs two free accounts and about half an hour. A computer or a phone is easier than the headset. If a button has another name than here, look for the one that comes closest: these pages change now and then.

**Never put the App Secret in the game, in this repository or in a chat.** It only goes into Cloudflare, in step 3.

## 1. Meta: make an app

1. Go to <https://developers.meta.com/horizon/manage> and log in with your Meta account. Meta may want to check your account with a phone number or a bank card. For some developer things you have to be 18 or older.
2. Make an organization when it asks for one. Any name is fine, but you can't change it later.
3. Press **Create New App**. Name: `VR Baseplate`. Platform: Meta Horizon Store. You never have to publish it.
4. Open the app. In the menu on the left, go to **Development > API**. The **App ID** goes into `APP_ID` at the top of [worker.js](worker.js) (it is in there already). The **App Secret** is on the same page: you need it in step 3.
5. In the same menu, look for **Data Use Checkup** (under Requirements). Ask for **User ID** and for **User Profile**. Reason: "To show players their own username above their head, and to save what they unlocked." Send it in.
6. Go back to your organization. Its **organization ID** is the long number in the address bar: `.../manage/organizations/THIS NUMBER/`. It goes into `ORG_ID` in worker.js (it is in there already).
7. Look for **SSO** in the menu of your organization or team. Fill in this address, exactly like this, and press Submit: `https://aidenfoster246-arch.github.io/vr-baseplate/`

## 2. Cloudflare: make the small server

1. Make a free account at <https://dash.cloudflare.com>.
2. Go to **Storage & Databases > KV** and make a store. Name: `saves`.
3. Go to **Workers & Pages**, press **Create application** and take **Hello World**. Name: `vr-baseplate`. Press **Deploy**.
4. Press **Edit code**. Take everything away that is there, and put in everything from [worker.js](worker.js). Press **Deploy**.

## 3. Cloudflare: fill in the secret

Open your worker, and go to **Settings**.

1. Under **Bindings**, add a **KV namespace**. Variable name: `SAVES`. Store: `saves`.
2. Under **Variables and Secrets**, add these:

| Name | Type | Value |
| --- | --- | --- |
| `META_APP_SECRET` | **Secret** | the App Secret |
| `CROWN` | Text | the Meta username of the one player who gets the king's crown (you can leave this out) |

3. Press **Deploy**.

## 4. Check it

Open the address of your worker, something like `https://vr-baseplate.YOUR-NAME.workers.dev`. You see two green marks when nothing is missing. Under them is what Meta says to a wrong code that the server sends on purpose. Something about the *code* is good. Something about the *access token* or the *app* means that the App ID or the App Secret is wrong.

Then that address goes into `ADDRESS` at the top of [account.js](../account.js), and everybody sees **Log in with Meta** on the start page.

## What it keeps

For every player: the number and the username that Meta gives, what he unlocked, and what he looks like. Nothing else, and no passwords: people log in at Meta itself. **Delete my account** on the start page takes it all away. The free plan of Cloudflare is enough for about 1,000 savings a day.
