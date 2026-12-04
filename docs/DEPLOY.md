# Deploying MD Editor to Hostinger

This guide puts MD Editor on a subdomain such as `notes.example.com` and deploys it from
GitHub. After that, every push to `main` updates the site.

The server only needs PHP. Everything the browser needs is already built and committed in
`assets/vendor` and `assets/fonts`, so there is nothing to build or install on Hostinger.

## What you need

- A Hostinger **web or cloud hosting** plan with a PHP website. Git deployment is in hPanel
  under **Advanced → GIT**.
- This repository on GitHub.
- A domain that points to Hostinger.

## 1. Create the subdomain

1. In hPanel, open **Domains → Subdomains**. In the newer dashboard this is under
   **Websites → Manage → Domains → Subdomains**.
2. Type the name, for example `notes`, and create it. Hostinger makes a folder for it inside
   `public_html`, for example `public_html/notes`. Write the folder name down: you deploy into it.
3. A new subdomain can take up to 24 hours to start working.

## 2. Set up PHP

In hPanel, open **Advanced → PHP Configuration**:

1. **PHP version**: choose **8.3**. Any version from 8.1 up works.
2. **PHP extensions**: tick **pdo_sqlite** and **sqlite3**. Also tick **fileinfo** and
   **mbstring** if they are off. They are optional but recommended.
3. **PHP options**: images can be as large as `upload_max_filesize` and `post_max_size` allow,
   up to 20 MB. The setup page warns below 8 MB. `16M` for both is a good choice.

## 3. Turn on HTTPS

In hPanel, open **Security → SSL** and install the free certificate for the subdomain. From then
on, always open the app with `https://`.

## 4. Connect GitHub and deploy

1. In hPanel, open **Advanced → GIT** and click **Connect with GitHub**. In the GitHub window,
   install the Hostinger app and give it access to this repository.
2. Pick the repository and the branch **main**.
3. Set the **Deploy directory** to the subdomain's folder: click **Change** and pick, for
   example, `public_html/notes`.
4. Click **Deploy**.

Automatic deployment is on by default, so every push to `main` deploys again. You can turn it
off and on with the **Auto-deployment** menu next to the repository.

> **Keep your own files out of the deploy folder.** Each deploy replaces the files in that folder
> with the ones in the repository. Your documents, images and settings are not there. They are in
> `md-data`, a folder next to `public_html`, which deploys never touch and no web address can reach.
>
> For the same reason, don't deploy another repository into `public_html` itself while this
> app sits in a folder inside it.

## 5. Run the setup page

1. Open `https://notes.example.com/`. The first visit shows **Set up MD Editor** with a server
   check. If an item is marked ✕, the page says how to fix it.
2. Next, the page asks for a **setup code**. It proves the person setting up the app controls the
   hosting account:
   - In hPanel, open **Files → File Manager**.
   - Go up from `public_html` to the folder that contains it, such as `domains/example.com/`.
   - Open `md-data`, then open `setup-code.txt`.
   - Copy the code (it looks like `ABCD-EFGH-JKMN`) into the setup page.
3. Choose a username and a password of at least 10 characters. You are signed in straight away,
   and `setup-code.txt` is deleted.

If the check says PHP cannot create the data folder, create a folder named `md-data` next to
`public_html` in File Manager, then reload the page.

If `md-data` already holds a library, for example after reinstalling, sign in on the setup page
with that library's username and password and it reconnects.

## Updating

1. Push to `main`.
2. Watch the deployment under **Advanced → GIT**.
3. Reload any open app tabs. Scripts and styles are sent with `no-cache`, so you always get the
   new version.

If a push doesn't deploy:

- Check that the branch is `main`.
- Turn **Auto-deployment** off and on again.

Only one deployment runs at a time, so later pushes wait their turn.

## Your data and backups

Everything you create lives in `md-data`:

| In `md-data` | What it holds |
| --- | --- |
| `config.php` | Settings written by the setup page, including a secret key. Keep it private. |
| `app.sqlite`, `app.sqlite-wal`, `app.sqlite-shm` | The library database: titles, folders, tags, the search index, settings and your account. |
| `files/` | Your documents, saved byte for byte with their line endings: `.md` and `.txt` files, and code files as `.code` whatever their language, so the server never runs them. |
| `media/` | Images you added to documents. |
| `versions/` | Earlier copies of documents, saved automatically before changes overwrite them. |
| `sessions/`, `logs/` | Sign-in sessions and the PHP error log. |

To back up, either:

- **From the app**: **Export everything as .zip** (in the account menu, or **Settings → Backup**)
  downloads your documents in their folders, with their pictures, tags, favorites, locks and
  dates, as one `.zip`. **New → Import a .zip file…** brings it all back, here or on another MD
  Editor. It leaves out the trash, the version history, your settings and your account.
- **Everything, from hPanel**:
  1. In File Manager, right-click `md-data` and choose **Compress**.
  2. Download the archive.

Do it now and then, and before big changes. A backup taken while you are not editing is the
most consistent.

To restore the hPanel archive, upload it next to `public_html` and extract it in place of
`md-data`.

## The trash, and an optional cron job

Documents in the trash are deleted for good after 30 days. The app does this by itself once a
day, when the library is opened, so there is nothing to set up. A cron job makes it happen on
time even on days you don't open the app:

1. In hPanel, open **Advanced → Cron Jobs**.
2. Create a **Custom** cron job with this command, using your own account folder and subdomain
   folder:

   ```bash
   /usr/bin/php /home/u123456789/domains/example.com/public_html/notes/app/cron.php
   ```

   File Manager shows the account folder (`u123456789`) at the top of its folder path.
3. Set it to run once a day, for example at 03:00, and save it.

Each run prints one line, such as `deleted 2 documents that had been in the trash for more than
30 days`. The script refuses to run from the web.

To keep documents in the trash longer, or until you empty it yourself, open
`md-data/config.php` in File Manager and add this line just above the last line (`);`):

```php
  'trash_days' => 90,
```

`0` keeps the trash until you empty it, and any number of days up to 3650 works. The trash
screen and the cron job both follow it.

## Troubleshooting

- **Blank page or "500 Internal Server Error"**: read `md-data/logs/php-errors.log`, and check
  that PHP is 8.1 or newer.
- **The setup page marks full-text search with ✕**: choose a newer PHP version (8.3). Search
  needs SQLite 3.27 or newer, built with FTS5, and the check names the version it found. If a
  newer PHP doesn't help, ask Hostinger support for a PHP version that has it.
- **Images won't upload**: raise `upload_max_filesize` and `post_max_size` (step 2).
- **"Too many sign-in attempts"**: after 8 wrong passwords from one address within 15 minutes,
  sign-in pauses for that address. Wait up to 15 minutes and try again.
- **Signed out after a while**: without **Keep me signed in**, 12 hours without activity signs you
  out. With it, you stay signed in for 30 days on that device.
- **Forgot your password**: there is no reset email, because the app has a single account.
  - If your plan has SSH (**Advanced → SSH Access**), open the folder that contains `md-data` and
    set a temporary password:

    ```bash
    php -r '$db = new PDO("sqlite:md-data/app.sqlite"); $db->prepare("UPDATE users SET password_hash = ? WHERE id = 1")->execute([password_hash($argv[1], PASSWORD_DEFAULT)]);' 'temporary password here'
    ```

  - Then sign in, and choose a new password from the account menu (**Change password…**).
- **A document shows warnings in the browser console about "Content Security Policy" and
  inline event handlers**: the document contains HTML such as `onerror="…"`. The browser reports
  it while the sanitizer reads the HTML. The attributes are removed before anything is shown, and
  they never run.
