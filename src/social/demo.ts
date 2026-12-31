/**
 * Local residents for builds without a backend, so the town can still be tried
 * out. They are clearly marked as bots in the UI and never appear online.
 */
import type { BuildingChannelMessage, PresenceEntry } from './types'

const bot = (
  id: string,
  handle: string,
  room: string,
  body: string,
  visor: string,
  built: 0 | 1 | 2,
  x: number,
  y: number,
): PresenceEntry => ({
  key: id, userId: id, handle, body, visor, built, x, y,
  buildingId: `room:${room}`, buildingName: null, district: null, statusText: 'Practice bot', dmPolicy: 'all',
})

export const DEMO_PEOPLE: PresenceEntry[] = [
  bot('bot-mira', 'Mira', 'plaza', '#ff4fa3', '#ffd45c', 0, 20.5, 16.5),
  bot('bot-kai', 'Kai', 'plaza', '#ffb347', '#22e6ff', 1, 29.5, 13.5),
  bot('bot-juno', 'Juno', 'noodles', '#63ff9b', '#ffffff', 2, 8.5, 7.5),
  bot('bot-rin', 'Rin', 'arcade', '#76dcff', '#ff3dd8', 0, 40.5, 6.5),
  bot('bot-sol', 'Sol', 'garden', '#aaff85', '#22e6ff', 1, 10.5, 24.5),
  bot('bot-vex', 'Vex', 'club', '#ff3dd8', '#63ff9b', 2, 24.5, 6.5),
]

const LINES: Record<string, string[]> = {
  'room:plaza': ['Hey! Click any place on the map to walk there.', 'Welcome! Try clicking on me.', 'The noodle bar is good for small talk.'],
  'room:noodles': ['Extra chili, always.', 'So, what did you do today?'],
  'room:arcade': ['Best game of all time. Go.', 'I am one point off the high score.'],
  'room:garden': ['Nice and quiet in here.', 'I come here to think.'],
  'room:club': ['What are you listening to lately?', 'This track is on repeat for me.'],
  'room:lab': ['What are you building?', 'It works on my machine.'],
  'room:market': ['Show me something cool you found.', 'I am trading stickers.'],
  dm: ['This is a practice chat, so only you can see it.', 'Got it! Real people will reply here once chat is connected.'],
}

let serial = 0
const line = (room: string) => {
  const lines = LINES[room] ?? LINES.dm
  return lines[serial++ % lines.length]
}

const speak = (room: string, content: string, at: number): BuildingChannelMessage => {
  const who = DEMO_PEOPLE.find((p) => p.buildingId === room) ?? DEMO_PEOPLE[0]
  return { id: -++serial, userId: who.userId, handle: who.handle, body: who.body, visor: who.visor, content, at }
}

export const demoWelcome = (room: string) => [speak(room, line(room), Date.now() - 60_000)]
export const demoReply = (room: string, _said: string) => speak(room, line(room), Date.now())
