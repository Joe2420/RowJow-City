# 0020 Comments and files on tasks

Date: 23 Dec 2026. Status: merged 23 Dec 2026 (PR 36).

## Context

The master prompt asks for comments and attachments on tasks. Until now joe could only steer a task by writing a new one, or by sending finished work back.

## Decision

**joe can add comments and files to any task**, in the task's window. The agent on the task and the Auditor read them as part of the task, so the work is checked against the same words. Search finds them too.

**A comment is an instruction; a file is information.** Comments come only from joe, behind his login, so agents follow them, the newest first. The text of a file may come from anywhere, so it is fenced and marked as information, not instructions.

**Agents read text, Word, PowerPoint, Excel and PDF files.** Pictures and other files are kept for joe, and the agent is told only the name.

**Everything has a limit.** 5 MB a file and 10 files a task. An agent gets the last 20 comments and at most 24,000 characters of file text, so attachments can't run up a large bill.

**Files are kept in the database**, so the daily backup has them. They are only ever sent as a download, never shown as a page of the console.

## Limits

- An agent that is already writing doesn't see a new comment until the work comes back. The window says so.
- A comment on a finished task doesn't restart it; joe sends the answer back for that.
- Research reports still cite only web pages, not an attached file.
