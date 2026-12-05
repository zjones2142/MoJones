// Rebuilds the "Past Shows" list in index.html from the band's public
// Google Calendar. Run daily by .github/workflows/update-past-shows.yml.
// No dependencies: needs Node 18+ (for fetch).
//
// What shows up on the site is the event title as typed in Google Calendar
// (with any trailing time range like "6-9" or "1pm-4pm" removed), plus the
// town from the event's location when the title doesn't already name it.
// Cancelled events, anything still in the future, and anything older than
// 18 months are left out.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const CALENDAR_ID =
  "bc6fcf8746869744bfee60fe29645aaa97efe4d76dfb135f6cef8915211dde6f@group.calendar.google.com";
const TIME_ZONE = "America/Chicago";
const ICS_URL = `https://calendar.google.com/calendar/ical/${encodeURIComponent(CALENDAR_ID)}/public/basic.ics`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const htmlPath = path.join(root, "index.html");
const START = "<!-- PAST-SHOWS:START (auto-generated daily from Google Calendar; do not edit by hand) -->";
const END = "<!-- PAST-SHOWS:END -->";

function unfold(ics) {
  return ics.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function unescapeText(s) {
  return s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

function parseDate(params, value) {
  // All-day: 20261122
  if (/^\d{8}$/.test(value)) {
    return { date: new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T12:00:00Z`), allDay: true };
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  // Local time with TZID (or floating). Treat as Central time, which is what
  // the band's calendar uses; good enough for picking the calendar day.
  const guess = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  const offsetH = /TZID=/.test(params) ? centralOffsetHours(guess) : 0;
  return { date: new Date(guess.getTime() - offsetH * 3600e3), allDay: false };
}

function centralOffsetHours(d) {
  const local = new Date(d.toLocaleString("en-US", { timeZone: TIME_ZONE }));
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
  return (local - utc) / 3600e3;
}

function parseEvents(ics) {
  const events = [];
  let cur = null;
  for (const line of unfold(ics).split("\n")) {
    if (line === "BEGIN:VEVENT") cur = {};
    else if (line === "END:VEVENT") { if (cur) events.push(cur); cur = null; }
    else if (cur) {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const left = line.slice(0, idx);
      const value = line.slice(idx + 1);
      const [name, ...params] = left.split(";");
      if (name === "DTSTART") cur.start = parseDate(params.join(";"), value.trim());
      else if (name === "SUMMARY") cur.summary = unescapeText(value);
      else if (name === "LOCATION") cur.location = unescapeText(value);
      else if (name === "STATUS") cur.status = value.trim();
    }
  }
  return events;
}

function cleanTitle(s) {
  return s
    .replace(/\s*\(?\d{1,2}(:\d{2})?\s*(am|pm)?\s*[-–]\s*\d{1,2}(:\d{2})?\s*(am|pm)?\)?\s*$/i, "")
    .replace(/\s*[-–]\s*/g, " - ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

function townFrom(location = "") {
  // Find "Town, MO" (two-letter state) in the address.
  const m = location.match(/([A-Za-z][A-Za-z .']+),\s*([A-Z]{2})\b(?:\s*\d{5})?/g);
  if (!m) return "";
  const last = m[m.length - 1].match(/([A-Za-z][A-Za-z .']+),\s*([A-Z]{2})/);
  return `${last[1].trim()}, ${last[2]}`;
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const res = await fetch(ICS_URL);
if (!res.ok) throw new Error(`Calendar fetch failed: ${res.status}`);
const now = new Date();
// Only list shows from the last 18 months; older ones drop off.
const MONTHS_BACK = 18;
const cutoff = new Date(now);
cutoff.setMonth(cutoff.getMonth() - MONTHS_BACK);

const shows = parseEvents(await res.text())
  .filter((e) => e.start && e.summary && e.status !== "CANCELLED" && e.start.date < now && e.start.date >= cutoff)
  .sort((a, b) => b.start.date - a.start.date)
  .map((e) => {
    const title = cleanTitle(e.summary);
    const town = townFrom(e.location);
    const townName = town.split(",")[0];
    // Skip the town if the title already has one ("Venue - Town") or names it.
    const showTown = town && !title.includes(" - ") && !title.toLowerCase().includes(townName.toLowerCase());
    const dateText = e.start.date.toLocaleDateString("en-US", {
      timeZone: e.start.allDay ? "UTC" : TIME_ZONE,
      month: "short", day: "numeric", year: "numeric",
    });
    return `      <li><span class="date">${dateText}</span> ${escapeHtml(title)}${showTown ? ` &middot; ${escapeHtml(town)}` : ""}</li>`;
  });

const html = await readFile(htmlPath, "utf8");
const s = html.indexOf(START);
const e = html.indexOf(END);
if (s < 0 || e < 0) throw new Error("Past shows markers not found in index.html");

const block = `${START}\n${shows.join("\n")}\n      ${END}`;
const updated = html.slice(0, s) + block + html.slice(e + END.length);

if (updated !== html) {
  await writeFile(htmlPath, updated);
  console.log(`Updated past shows (${shows.length} shows).`);
} else {
  console.log("Past shows already up to date.");
}
