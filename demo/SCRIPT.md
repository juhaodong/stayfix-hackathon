# Demo video script (2 minutes)

The storyline follows one real case from the challenge data pack: Lindenhof Loft 31 in Berlin, a gas boiler showing F.28 (situation S01), with the arrival from situation S02. The external technician is Haustechnik Kowalczyk.

## The outline, as planned

1. How we broke the problem down: transparency, clarity, context.
2. Let's start with context: walk through the background knowledge the platform holds, what context we give the agent (manuals, floor plans, booking details and more) and how we manage it.
3. With this context the agent handles requests efficiently and specifically. The guest arrives and can't work out how to open the door; once inside, something in the bathroom doesn't work; with the agent's help the guest tries a few things, none of them solves it, and the agent escalates to a human.
4. So, what's on the other side: the console's daily work. A guest-support colleague gets a push notification, sees that the agent is looking for a person, books an external technician, and the technician accepts the job in their own app.
5. At the same time, the guest's app: every update is visible to the guest, including the technician on the way. The technician arrives but can't fix it, a new part has to be ordered; after the technician leaves, the team asks the agent in the group chat to decide on a refund.
6. How we designed the operations side: the overview a guest-support colleague sees, the map-based board, why a group chat is the carrier of transparency, and how playbooks are distilled at the end.
7. Many parallel live test screens at once, running all kinds of problems (fast): we tested almost every scenario provided, and the agent does well.
8. This is not something for Monday: you can start using it now. Our QR codes.

## Shots

| # | What the viewer sees | Product parts |
|---|---|---|
| 1 | Three words on screen: transparent, clear, context | Title cards |
| 2 | Console apartment page for Loft 31: check-in steps across gate, house door and apartment door; equipment with status; the floor plan; knowledge entries such as the Vaillant reset guide; the booking | Apartments, floor plans, knowledge, reservations |
| 3 | Guest app: the reservation page and check-in guide; Anna asks how to get in and calls Fixie by voice at the back building; at her apartment door she opens the third tab, Home, and taps "Open the door" on the smart lock card: her own code unlocks and opens it, she is checked in and Fixie's two-line welcome (Wi-Fi name, check-out time) lands in her chat; then "Thanks! But there's no hot water…": Fixie walks through the F.28 reset, it fails, Fixie hands over to a person | Guest app, Fixie, smart-lock events, voice calls (Gradium) |
| 4 | Console: a push notification; the case group shows Fixie asking for a person; the colleague books Haustechnik Kowalczyk for the time they offered; the field app shows the job, the technician accepts it | Notifications, case group, technician visit, field app |
| 5 | Split screen, guest app and field app: status updates reach the guest; "On my way" shows the technician approaching; on site: ignition electrode broken, part arrives Monday; Fixie looks up a nearby place to shower or a hotel; in the group the team asks Fixie, which proposes a refund within limits; a colleague approves | Guest status, live location, field app reports, outside-world lookup (Tavily), decisions |
| 6 | Console overview, the board on the city map, the group chat as the shared record, a playbook distilled from closed cases | Board, case groups, playbook learning |
| 7 | A wall of browser windows: AI-played guests run the pack's situations in parallel, each with a judge's verdict | Scenario simulator |
| 8 | QR codes for the guest app, the console and the field app | Live deployments |

Models: Fixie runs on Gemini. Security: CI with Aikido scanning on every pull request.
