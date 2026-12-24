# Banners and files

A company shares banners, a media kit or anything else its affiliates need
from **Program settings → Banners and files**. Approved affiliates see them in
their portal, on our domain and on the company's own, right under their
links and ready-made posts.

## What can be shared

- PNG, JPEG, WebP and GIF images, PDFs and zip archives, up to 5 MB each.
  What a file is comes from its bytes, not its name, so a renamed web page or
  SVG is refused. SVG is left out on purpose: it can carry script.
- At most 50 files a program and 100 MB a workspace, all kept in the database
  like the company's logo, so every install has it without extra storage.

## What affiliates get

- Each file with its name, size in pixels for images, kind and weight, and a
  **Download** button.
- For images, **Banner code**: a link around the image, pointing to the
  company with the affiliate's own referral link, to paste into their site.

## How files are served

`GET /v1/files/{fileId}` needs no sign-in, so a banner shows on the
affiliate's site. The ID is random and can't be guessed, but anyone with the
address can open the file: don't share anything private this way. The file's
name is left out of the address because ad blockers drop addresses that look
like ads (such as `leaderboard-728x90.png`); downloads still get their name.

- Images are shown in the browser; PDFs and zips download.
- Every response carries `X-Content-Type-Options: nosniff` and a sandboxing
  `Content-Security-Policy`, so nothing in a file runs as part of our site.
- A file never changes after upload, so it's cached for a day. Removing one
  makes its address answer 404, which breaks banners already in use.

## API and agents

Owners and admins manage files at
`/v1/workspaces/{workspaceId}/programs/{programId}/files` (list, `POST` with
`fileName` and `data` as base64, `PATCH` to rename, `DELETE`); members can
list them. Uploads are the one request allowed above the API's usual 2 MB
body limit. Agents get the same through the MCP tools in
[ai-agents.md](ai-agents.md).
