# Move from Microsoft To Do

Microsoft is retiring To Do on the web and in every app on June 30, 2027, for personal accounts too, and won't move your tasks anywhere else ([Microsoft's notice](https://support.microsoft.com/en-us/planner/to-do-to-planner)). With the official plugin "Microsoft To Do import", you sign in to Microsoft and bring your lists and tasks into NextTodo in one go. The service it reads them from will retire later too, on a date Microsoft hasn't given yet, so don't leave it too long.

## Import

1. In "Settings → Plugins → Add plugin", install "Microsoft To Do import" from Community plugins (NextTodo 1.2 or later). A page of that name is added to the sidebar.
2. Open it and tap "Sign in to Microsoft". Sign in on the page that opens, agree to let NextTodo read your tasks, and come back to NextTodo. The page says "Unverified" because the app was registered by a person, without Microsoft's publisher verification.
3. Look over the preview: how many tasks there are, and what can't come as it is and what becomes of it. Here you choose which lists to import, the folder they go into, whether completed tasks come too, and whether steps become a checklist or tasks.
4. Tap "Import". Not what you wanted? Tap "Undo", choose other options and import again.

The plugin only reads To Do and never changes what is there. The sign-in lasts while the page is open, isn't kept, and doesn't pass through NextTodo's server. For an account of a company or school, an administrator may have to approve it first.

If you can't sign in on the web, your server's address doesn't start with https://: import in the app instead. The web version used on this device can't install community plugins, so use the app there too.

## What things are called {#names}

| To Do | NextTodo |
|---|---|
| List | [Folder](./basics#folders), which can hold more folders; what is in the default list, "Tasks", goes right into the place you choose |
| Task | Task |
| Step | A checklist in the description. Where steps have an order, choose "As tasks": they become [prerequisites](./basics#set-dependencies) of the task and come up in "Next" one after another |
| Important | Starred |
| Category | [Tag](./basics#tags) |
| Due date, reminder, repeat | The same: see [Due dates and reminders](./basics#due-dates-and-reminders) and [Repeating tasks](./basics#repeating-tasks) |
| Note | Description |
| Planned | "Next" groups tasks by due date; there is a [calendar](./basics#calendar) too |
| Shared list | [Shared folder](./share): invite people again after importing, as Microsoft doesn't say who a list is shared with |

Microsoft doesn't give out groups of lists, an order of your own or what is in My Day, so those can't come. Nor does it let the files of personal accounts be read: the preview lists the tasks that have some, for you to download from To Do and add to the tasks yourself.

## My Day in NextTodo {#my-day}

To Do empties My Day every night, and you pick what to do each day. In NextTodo you don't have to pick: "Next", the home page, lists every task whose prerequisites are done and that is available by now, with those overdue and due today at the top.

If you still like to pick, there are two ways:

- **See what is due today**: open "Settings → Pages", tap "Add a filter page" and choose "Today" under "Common". It becomes a page in the sidebar; see [Today, Inbox and other pages](./basics#pages). To put a task on today, [reschedule](./basics#edit-tasks) it to today.
- **Pick without setting a due date**: star the tasks. Choose "Starred" under "Common" there too, and they get a page of their own in the sidebar, like "Important" in To Do. What you don't finish is still there tomorrow.

To be reminded to look at a set time each day, turn on the built-in "Daily digest" in "Settings → Plugins", then pick the time in "Settings → Reminders": it notifies you once of what is due today and overdue.

## After moving

- Everything in To Do stays as it was, and the two don't sync. If you add more in To Do, import again: tasks imported before and still here are skipped, leaving your changes alone.
- Once you're done importing, you can remove the plugin; the imported tasks stay. Then take back NextTodo's access at [account.live.com/consent](https://account.live.com/consent/Manage), or for an account of a company or school at [myapps.microsoft.com](https://myapps.microsoft.com).
- New to NextTodo? See [Get started](./) and [The basics](./basics). What differs most is the order of things: once tasks have their prerequisites, "Next" lists only what you can do now.
