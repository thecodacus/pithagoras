import type { Plural } from "@pithagoras/extension-api";

/**
 * The subagent extension's texts in German, each by what the code says in English: a text, or a count's forms (see
 * `tp`). Those the portal says the same way are here as well, as the portal has them.
 */
export const de: Record<string, string | Plural> = {
  "A subagent's chat is made in the mode of the chat it works for — code mode, a mode you made, an extension's — with that mode's tools and instructions. Off, it works in Standard mode, without the code tool and the instructions, but never with a tool the mode switched off. One kept keeps the mode it was made in.":
    "Der Chat eines Subagents wird im Modus des Chats angelegt, für den er arbeitet — Code-Modus, ein eigener Modus, der einer Erweiterung — mit den Tools und Anweisungen dieses Modus. Aus, arbeitet er im Standardmodus, ohne das Code-Tool und die Anweisungen, aber nie mit einem Tool, das der Modus abgeschaltet hat. Ein behaltener behält den Modus, in dem er angelegt wurde.",
  "A {tool} tool: the agent hands a self-contained task to a second agent, which works in a chat of its own with the chat's folder, tools and checks, and gets its answer back. You can watch it beside the chat and give it instructions while it works.":
    "Ein {tool}-Tool: Der Agent gibt eine abgeschlossene Aufgabe an einen zweiten Agenten weiter, der in einem eigenen Chat mit dem Ordner, den Tools und den Prüfungen des Chats arbeitet, und bekommt dessen Antwort zurück. Du kannst ihm neben dem Chat zusehen und ihm Anweisungen geben, während er arbeitet.",
  "Across every chat. One asked for beyond it waits for a free slot — its call waits in interrupt mode, and in the background it starts once another has finished. Each one is a model running.":
    "Über alle Chats. Einer, der darüber hinaus angefragt wird, wartet auf einen freien Platz — im Unterbrechen-Modus wartet sein Aufruf, im Hintergrund startet er, sobald ein anderer fertig ist. Jeder ist ein laufendes Modell.",
  "Applying…": "Wird angewendet…",
  "Background": "Hintergrund",
  "Chats have it from now on.": "Chats haben es ab jetzt.",
  "Default — {model}": "Standard — {model}",
  "Each subagent's chat is listed under its chat as a sub-chat, and the agent can give it a further task by its id. Off, it is only opened from the agents panel, and is not given more. Either way it is deleted with its chat.":
    "Der Chat jedes Subagents steht als Unterchat unter seinem Chat, und der Agent kann ihm über seine ID eine weitere Aufgabe geben. Aus, wird er nur aus dem Agenten-Panel geöffnet und bekommt nichts mehr. So oder so wird er mit seinem Chat gelöscht.",
  "Failed": "Fehlgeschlagen",
  "Fewer at once": "Weniger gleichzeitig",
  "Finished": "Fertig",
  "How a subagent runs against the agent": "Wie ein Subagent zum Agenten läuft",
  "Idle chats have it now; {n} busy chats have it from their next step.": {
    one: "Chats ohne laufende Aufgabe haben es jetzt; ein beschäftigter Chat hat es ab seinem nächsten Schritt.",
    other: "Chats ohne laufende Aufgabe haben es jetzt; {n} beschäftigte Chats haben es ab ihrem nächsten Schritt.",
  },
  "Interrupt": "Unterbrechen",
  "It waits for you in its chat.": "Er wartet in seinem Chat auf dich.",
  "Its chat is gone: it was deleted, or the subagent was stopped before it started.":
    "Sein Chat ist nicht mehr da: Er wurde gelöscht, oder der Subagent wurde gestoppt, bevor er anfing.",
  "Keep subagent chats": "Chats der Subagents behalten",
  "Loading…": "Wird geladen…",
  "Message for {name}": "Nachricht an {name}",
  "Model": "Modell",
  "More at once": "Mehr gleichzeitig",
  "No subagents in this chat yet. An extension's agent shows up here while it works, if the extension speaks the subagent protocol.":
    "In diesem Chat gibt es noch keine Subagents. Der Agent einer Erweiterung erscheint hier, während er arbeitet, wenn die Erweiterung das Subagent-Protokoll spricht.",
  "Open": "Öffnen",
  "Open as chat": "Als Chat öffnen",
  "Open it to answer": "Zum Antworten öffnen",
  "Open its chat, to read it whole or go on with it": "Seinen Chat öffnen, um ihn ganz zu lesen oder darin weiterzumachen",
  "Same as the chat": "Wie der Chat",
  "Send to the subagent": "An den Subagent senden",
  "Sent: “{text}”": "Gesendet: „{text}“",
  "Starting…": "Wird gestartet…",
  "Stop": "Stoppen",
  "Stopped": "Gestoppt",
  "Subagent": "Subagent",
  "Subagent model": "Modell der Subagents",
  "Subagents": "Subagents",
  "Subagents at once": "Subagents gleichzeitig",
  "Subagents work in the chat's mode": "Subagents arbeiten im Modus des Chats",
  "Subagents in this chat run on": "Subagents in diesem Chat laufen auf",
  "Tell {name} something…": "Sag {name} etwas…",
  "The agent goes on working while the subagent runs, and its answer arrives as a message when it is done. The agent and its subagent run at once: on local hosting that is two model calls at the same time.":
    "Der Agent arbeitet weiter, während der Subagent läuft, und dessen Antwort kommt als Nachricht, sobald sie fertig ist. Agent und Subagent laufen gleichzeitig: Lokal gehostet sind das zwei Modellaufrufe zur selben Zeit.",
  "The agent waits for the subagent's answer before it goes on. One agent works at a time — safe on a single GPU or a local model.":
    "Der Agent wartet auf die Antwort des Subagents, bevor er weitermacht. Es arbeitet immer nur ein Agent — sicher auf einer einzelnen GPU oder mit einem lokalen Modell.",
  "The agents working beside this one": "Die Agenten, die neben diesem arbeiten",
  "The model the chat is on when it starts one": "Das Modell, das der Chat hat, wenn er einen startet",
  "The one it is on when it starts one": "Das Modell, das er hat, wenn er einen startet",
  "This chat's model": "Das Modell dieses Chats",
  "this chat's model": "das Modell dieses Chats",
  "This subagent does not take messages.": "Dieser Subagent nimmt keine Nachrichten an.",
  "Waiting for you": "Wartet auf dich",
  "waiting for you": "wartet auf dich",
  "Watch": "Zusehen",
  "What a subagent runs on unless its chat says otherwise (in the chat's model menu). The chat's own is the one already loaded, so no second model is started.":
    "Worauf ein Subagent läuft, sofern sein Chat nichts anderes sagt (im Modellmenü des Chats). Das Modell des Chats ist schon geladen, also wird kein zweites gestartet.",
  "Working": "Arbeitet",
  // Swarm and a workflow's card (Swarm.tsx, WorkflowCard.tsx), and its setting.
  "Swarm": "Schwarm",
  "swarm": "Schwarm",
  "What Swarm does": "Was Schwarm macht",
  "Lets the agent split a big task across many agents. It writes a short script as the plan; the agents work through it in this chat's folder, and their results come back as one answer. Watch or stop each in the Subagents panel. Works at any effort level.":
    "Lässt den Agenten eine große Aufgabe auf viele Agenten verteilen. Er schreibt ein kurzes Skript als Plan; die Agenten arbeiten es im Ordner dieses Chats ab, und ihre Ergebnisse kommen als eine Antwort zurück. Jeden im Subagents-Panel beobachten oder stoppen. Geht mit jedem Aufwand.",
  "Swarm is on: the agent can hand a task to many agents": "Schwarm ist an: Der Agent kann eine Aufgabe an viele Agenten geben",
  "Running": "Läuft",
  "Cut off by a restart": "Durch einen Neustart abgebrochen",
  "failed": "fehlgeschlagen",
  "stopped": "gestoppt",
  "reused": "wiederverwendet",
  "{n} agents": { one: "{n} Agent", other: "{n} Agenten" },
  "{n} working": { one: "{n} arbeitet", other: "{n} arbeiten" },
  "Watch it in the Subagents panel": "Im Subagents-Panel zusehen",
  // The compact card of a run and the Swarm panel (WorkflowCard.tsx, WorkflowPanel.tsx).
  "{done} of {n} done": "{done} von {n} fertig",
  "starting": "startet",
  "Open the run beside the chat": "Den Lauf neben dem Chat öffnen",
  "{n} done": { one: "{n} fertig", other: "{n} fertig" },
  "{n} reused": { one: "{n} wiederverwendet", other: "{n} wiederverwendet" },
  "{n} waiting": { one: "{n} wartet", other: "{n} warten" },
  "{n} failed": { one: "{n} fehlgeschlagen", other: "{n} fehlgeschlagen" },
  "{n} stopped": { one: "{n} gestoppt", other: "{n} gestoppt" },
  "No workflow has run in this chat yet. With Swarm on (in the effort menu), the agent can hand a big task to many agents, and each run is shown here.":
    "In diesem Chat lief noch kein Workflow. Mit Schwarm an (im Aufwand-Menü) kann der Agent eine große Aufgabe an viele Agenten geben, und jeder Lauf wird hier gezeigt.",
  "Workflows": "Workflows",
  "The run before": "Der Lauf davor",
  "{at} of {n}": "{at} von {n}",
  "The run after": "Der Lauf danach",
  "Result": "Ergebnis",
  "No agent asked for yet": "Noch kein Agent angefordert",
  "No agents": "Keine Agenten",
  "Log": "Protokoll",
  "Script": "Skript",
  "{n} lines": { one: "{n} Zeile", other: "{n} Zeilen" },
  "The script of run {run}, run again.": "Das Skript von Lauf {run}, noch einmal ausgeführt.",
  "This page does not have the call's script.": "Diese Seite hat das Skript des Aufrufs nicht.",
  "Args": "Argumente",
  "resumed from {run}": "fortgesetzt von {run}",
  "The workflows this chat ran": "Die Workflows, die dieser Chat ausgeführt hat",
  "Most agents in one workflow": "Höchstens so viele Agenten pro Workflow",
  "With Swarm on in a chat (its effort menu), the agent can run a {tool}: a short script that hands parts of a task to many agents and brings their results back as one. A run starts at most this many; how many work at once is Subagents at once.":
    "Mit Schwarm an in einem Chat (in seinem Aufwand-Menü) kann der Agent einen {tool} ausführen: ein kurzes Skript, das Teile einer Aufgabe an viele Agenten gibt und ihre Ergebnisse als eine zurückbringt. Ein Lauf startet höchstens so viele; wie viele gleichzeitig arbeiten, sagt Subagents gleichzeitig.",
  "Workflows in the background": "Workflows im Hintergrund",
  "A workflow's call returns at once, whatever the mode above: the chat stays free while its agents work, you can go on talking to the agent, and the result arrives as a message. Stop it from its card or the Swarm panel. Off, the agent waits for the workflow's result, and the chat's Stop stops it. In the background the agent and the workflow's agents can run at once: on local hosting that is several model calls at the same time.":
    "Der Aufruf eines Workflows kehrt sofort zurück, gleich welcher Modus oben gilt: Der Chat bleibt frei, während seine Agenten arbeiten, du kannst weiter mit dem Agenten sprechen, und das Ergebnis kommt als Nachricht. Gestoppt wird er auf seiner Karte oder im Schwarm-Panel. Aus wartet der Agent auf das Ergebnis des Workflows, und Stoppen im Chat stoppt ihn. Im Hintergrund können der Agent und die Agenten des Workflows gleichzeitig laufen: Bei lokalem Hosting sind das mehrere Modellaufrufe zur selben Zeit.",
};
