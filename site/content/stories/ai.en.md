---
title: AI your way
name: AI your way
description: Work with the built-in assistant, a model on your own computer, the terminal or an agent you already use. They all change the same document, and you can undo each step.
teaser: The assistant, a model on your computer, the terminal or your own agent, all in the same document.
headline: "One document. *Whoever you ask.*"
lead: >
  You decide who helps: the assistant in the app, a model on your own computer, a command in the terminal or an agent
  you already work with. They all change the same file, and every change can be taken back.
history: Steps in the file
note: >
  The page you see is a real OpenFini design. For this story a script changed it step by step, through the same MCP
  server and the same command that agents and people use, and the terminal shows what the command really printed. No
  other AI program took part. The speech bubbles and the list of steps are drawn.
models_title: Where the thinking happens
models_lead: AI is off until you switch it on. Then you choose where your request goes.
doors_ai_title: Who can work in your files
doors_ai_lead: Four ways in. Each one asks before it changes anything it was not allowed to change.
rules_title: You stay in charge
setup_title: Connect your own agent
setup_note: >
  Turn on the MCP server under Settings, Artificial intelligence, then run this line. The guide also has settings for
  Codex, Cursor and OpenCode; we have not checked those by hand yet.
cta_title: Ask someone. Or do it yourself.
cta_lead: Everything in OpenFini also works without AI.
docs: site-en:docs/dev/mcp-server/
docs_label: Read the MCP guide
---

## You ask the assistant. {assistant now}

> Make a phone page for the café: logo, opening day, three things from the menu.

It builds the page from real layers. Nothing is a flat picture, so you can go on by hand at any point.

## Your own agent joins in. {agent now}

> Make it fit a night with northern lights.

A coding agent such as Claude Code connects through MCP, an open standard. OpenFini asks you first. Today this works
for designs in the Proto Studio.

## But now the date is hard to read. {lint now}

The new background swallowed the gray line under the name. A check in the terminal finds it and says how bad it is.

## One command repairs it. {fix now}

The date is readable again, and the spacing is even. The same check can run automatically whenever someone changes the
design.

## A model without internet translates. {local beta}

> Put the page into German.

The 1.4 beta downloads a language model and runs it on your computer. It is smaller than the big online models, but
good enough for texts and simple steps, and nothing leaves your device.

## And if you do not like it? {undo now}

Then take it back. Every request is one step in the history, no matter who made it. Scroll up and you can watch it
happen.

## A service of your choice {model-cloud now}

You enter your own key. Requests go straight from your device to that provider, with no OpenFini server in between.

## Ollama or LM Studio {model-own now}

If you already run models on your computer or in your network, OpenFini uses them.

## A private model from the app {model-local beta}

One click downloads the model and the program that runs it, between 0.8 and 7 GB. After that it works offline.

## None at all {model-none now}

The studios are complete without AI. You will not be reminded of it either.

## The assistant in the app {way-assistant now}

It works in Vector, Pixel, Layout, Code, Office and Scene, sees what you selected, and can use tools of other MCP
servers that you connect.

## The command `ofini` {way-cli now}

Checks, repairs, converts and creates files in the terminal. In 1.3.3 it needs Node.js and the source code; the 1.4
beta installs it together with the desktop app.

## Agents in the Proto Studio {way-mcp now}

Read a design, take screenshots, check it, and change it if you allow that. The server listens only on your own
computer.

## Agents in every studio {way-all dev}

The same for images, layouts, documents, films and code, with permissions you set per agent. This is written and in a
security review. We will release it when that is done.

## Ask first {rule-ask}

A new agent sees nothing until you say yes, and changes nothing until you allow changes.

## One step each {rule-undo}

Each change by an agent is one step in the history, with its name on it.

## Written down {rule-log}

The AI log shows which tool ran, when, and whether it worked.
