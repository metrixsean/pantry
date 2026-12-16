import {
  defineFunction,
  input,
  s,
  c,
  fl,
  inp,
  ref,
  col,
  expr,
  and,
  or,
  cond,
  withFilters,
  guard,
  expect,
  resp,
} from "@xano/sdk";
import { household } from "../tables/household.js";
import { location } from "../tables/location.js";
import { item } from "../tables/item.js";
import { alertLog } from "../tables/alert_log.js";
import { listIfMissing } from "./shopping.js";

export const EXPIRY_WINDOW_DAYS = 3;
export const WEEKLY_WINDOW_DAYS = 7;
export const TEST_ALERTS_PER_HOUR = 3;

export const testAlertLimitKey = (householdId: Parameters<typeof fl.concat>[0]) =>
  withFilters(c.text("rl:test-alert:"), fl.concat(householdId));

const DAILY_NOTE = "(pantry checks every night, you'll only hear about each item once)";
const WEEKLY_NOTE = "(this one comes every monday, it lists everything due in the coming week)";
const TEST_NOTE = "(this is a test someone sent from /settings, nothing got flagged)";

export const expiryDigest = defineFunction({
  name: "expiry_digest",
  description: "Subject and body of the email listing what's about to go off.",
  input: {
    household: input.text({ required: true }),
    items: input.json({ required: true }),
    days: input.int({ required: true }),
    note: input.text({ required: true }),
  },
  stack: [
    s.set_var("count", withFilters(inp("items"), fl.count())),
    s.set_var("noun", c.text("things")),
    s.conditional({
      when: expr(ref("count"), "=", c.int(1)),
      then: [s.update_var("noun", c.text("thing"))],
    }),
    s.array.map({
      source: inp("items"),
      transform: withFilters(
        c.text("- "),
        fl.concat(ref("$this.name")),
        fl.concat(" ("),
        fl.concat(ref("$this.location")),
        fl.concat("), use by "),
        fl.concat(ref("$this.expires_on")),
      ),
      as: "lines",
    }),
    s.set_var(
      "subject",
      withFilters(
        ref("count"),
        fl.to_text(),
        fl.concat(" "),
        fl.concat(ref("noun")),
        fl.concat(" in "),
        fl.concat(inp("household")),
        fl.concat(" going off soon"),
      ),
    ),
    s.set_var(
      "message",
      withFilters(
        c.text("Use these up in the next "),
        fl.concat(withFilters(inp("days"), fl.to_text())),
        fl.concat(" days:\n\n"),
        fl.concat(withFilters(ref("lines"), fl.join("\n"))),
        fl.concat("\n\n"),
        fl.concat(inp("note")),
      ),
    ),
  ],
  response: { subject: ref("subject"), message: ref("message") },
  tests: [
    {
      name: "one item",
      input: {
        household: c.text("home"),
        days: c.int(EXPIRY_WINDOW_DAYS),
        note: c.text(DAILY_NOTE),
        items: c.array([{ name: "milk", location: "fridge", expires_on: "2026-10-10" }]),
      },
      expect: [
        expect.to_equal(resp("subject"), c.text("1 thing in home going off soon")),
        expect.to_contain(resp("message"), c.text("- milk (fridge), use by 2026-10-10")),
        expect.to_contain(resp("message"), c.text("next 3 days")),
      ],
    },
    {
      name: "weekly note",
      input: {
        household: c.text("home"),
        days: c.int(WEEKLY_WINDOW_DAYS),
        note: c.text(WEEKLY_NOTE),
        items: c.array([{ name: "rice", location: "pantry", expires_on: "2026-10-14" }]),
      },
      expect: [
        expect.to_contain(resp("message"), c.text("next 7 days")),
        expect.to_contain(resp("message"), c.text("every monday")),
      ],
    },
    {
      name: "a few items",
      input: {
        household: c.text("flat 4"),
        days: c.int(EXPIRY_WINDOW_DAYS),
        note: c.text(DAILY_NOTE),
        items: c.array([
          { name: "yoghurt", location: "fridge", expires_on: "2026-10-09" },
          { name: "peas", location: "freezer", expires_on: "2026-10-11" },
        ]),
      },
      expect: [
        expect.to_equal(resp("subject"), c.text("2 things in flat 4 going off soon")),
        expect.to_contain(resp("message"), c.text("- yoghurt (fridge), use by 2026-10-09\n- peas (freezer)")),
      ],
    },
  ],
});

export const checkExpiringItems = defineFunction({
  name: "check_expiring_items",
  description:
    "Flags stocked items expiring within the window, clears the flag on ones that moved out of it, adds empty items to the shopping list unless they're already on it, and emails each household by its alert_frequency: newly flagged items nightly, or the coming week's items on mondays.",
  stack: [
    s.set_var(
      "cutoff",
      withFilters(c.now(), fl.epochms_add_secs(EXPIRY_WINDOW_DAYS * 86400), fl.epochms_date("Y-m-d", "UTC")),
    ),
    s.db.query({
      table: item,
      bind: [{ table: location, as: "loc", where: expr(col("location_id"), "=", col("loc.id")) }],
      where: [
        expr(col("expiring"), "=", c.bool(false)),
        expr(col("quantity"), ">", c.decimal(0)),
        expr(col("expires_on"), "!=", c.null()),
        expr(col("expires_on"), "<=", ref("cutoff")),
      ],
      eval: [
        { name: "loc.name", as: "location" },
        { name: "loc.household_id", as: "household_id" },
      ],
      sort: [{ sortBy: "expires_on", dir: "asc" }],
      as: "fresh",
    }),
    s.foreach({
      list: ref("fresh"),
      as: "row",
      body: [s.db.edit({ table: item, fieldValue: ref("row.id"), row: { expiring: true } })],
    }),
    s.db.query({
      table: item,
      where: [
        expr(col("expiring"), "=", c.bool(true)),
        or(expr(col("expires_on"), "=", c.null()), expr(col("expires_on"), ">", ref("cutoff"))),
      ],
      as: "stale",
    }),
    s.foreach({
      list: ref("stale"),
      as: "row",
      body: [s.db.edit({ table: item, fieldValue: ref("row.id"), row: { expiring: false } })],
    }),
    s.db.query({
      table: item,
      bind: [{ table: location, as: "loc", where: expr(col("location_id"), "=", col("loc.id")) }],
      where: [expr(col("quantity"), "<=", c.decimal(0))],
      eval: [{ name: "loc.household_id", as: "household_id" }],
      as: "empty",
    }),
    s.set_var("listed", c.int(0)),
    s.foreach({
      list: ref("empty"),
      as: "row",
      body: [
        s.function.run({
          fn: listIfMissing,
          input: { household_id: ref("row.household_id"), name: ref("row.name") },
          as: "added",
        }),
        s.conditional({
          when: expr(ref("added.listed"), "=", c.bool(true)),
          then: [s.update_var("listed", withFilters(ref("listed"), fl.add(1)))],
        }),
      ],
    }),
    s.set_var("by_household", withFilters(ref("fresh"), fl.index_by("household_id"))),
    s.set_var("week_by_household", c.obj({})),
    s.conditional({
      when: expr(withFilters(c.now(), fl.epochms_date("N", "UTC")), "=", c.text("1")),
      then: [
        s.set_var(
          "week_cutoff",
          withFilters(c.now(), fl.epochms_add_secs(WEEKLY_WINDOW_DAYS * 86400), fl.epochms_date("Y-m-d", "UTC")),
        ),
        s.db.query({
          table: item,
          bind: [{ table: location, as: "loc", where: expr(col("location_id"), "=", col("loc.id")) }],
          where: [
            expr(col("quantity"), ">", c.decimal(0)),
            expr(col("expires_on"), "!=", c.null()),
            expr(col("expires_on"), "<=", ref("week_cutoff")),
          ],
          eval: [
            { name: "loc.name", as: "location" },
            { name: "loc.household_id", as: "household_id" },
          ],
          sort: [{ sortBy: "expires_on", dir: "asc" }],
          as: "week_items",
        }),
        s.update_var("week_by_household", withFilters(ref("week_items"), fl.index_by("household_id"))),
      ],
    }),
    s.db.query({ table: household, as: "households" }),
    s.set_var("emailed", c.int(0)),
    s.foreach({
      list: ref("households"),
      as: "h",
      body: [
        s.set_var("due", withFilters(ref("by_household"), fl.get(ref("h.id"), c.array([])))),
        s.set_var("days", c.int(EXPIRY_WINDOW_DAYS)),
        s.set_var("note", c.text(DAILY_NOTE)),
        s.conditional({
          when: expr(ref("h.alert_frequency"), "=", c.text("weekly")),
          then: [
            s.update_var("due", withFilters(ref("week_by_household"), fl.get(ref("h.id"), c.array([])))),
            s.update_var("days", c.int(WEEKLY_WINDOW_DAYS)),
            s.update_var("note", c.text(WEEKLY_NOTE)),
          ],
        }),
        s.conditional({
          when: and(cond.notEmpty(ref("h.alert_email")), cond.notEmpty(ref("due"))),
          then: [
            s.function.run({
              fn: expiryDigest,
              input: { household: ref("h.name"), items: ref("due"), days: ref("days"), note: ref("note") },
              as: "digest",
            }),
            s.util.send_email({
              service_provider: "xano",
              to: ref("h.alert_email"),
              subject: ref("digest.subject"),
              message: ref("digest.message"),
            }),
            s.db.add({
              table: alertLog,
              row: {
                household_id: ref("h.id"),
                sent_to: ref("h.alert_email"),
                frequency: withFilters(ref("h.alert_frequency"), fl.first_notnull(c.text("daily"))),
                item_count: withFilters(ref("due"), fl.count()),
                subject: ref("digest.subject"),
                message: ref("digest.message"),
                sent_at: c.now(),
              },
            }),
            s.update_var("emailed", withFilters(ref("emailed"), fl.add(1))),
          ],
        }),
      ],
    }),
  ],
  response: {
    flagged: withFilters(ref("fresh"), fl.count()),
    cleared: withFilters(ref("stale"), fl.count()),
    emailed: ref("emailed"),
    listed: ref("listed"),
  },
});

export const testAlertDigest = defineFunction({
  name: "test_alert_digest",
  description:
    "Subject and body of a test alert: the usual digest tagged [test], or a note that a real alert would stay quiet.",
  input: {
    household: input.text({ required: true }),
    items: input.json({ required: true }),
    days: input.int({ required: true }),
  },
  stack: [
    s.set_var(
      "subject",
      withFilters(c.text("[test] nothing in "), fl.concat(inp("household")), fl.concat(" going off soon")),
    ),
    s.set_var(
      "message",
      withFilters(
        c.text("Nothing's due in the next "),
        fl.concat(withFilters(inp("days"), fl.to_text())),
        fl.concat(" days, so a real alert would stay quiet.\n\n"),
        fl.concat(TEST_NOTE),
      ),
    ),
    s.conditional({
      when: cond.notEmpty(inp("items")),
      then: [
        s.function.run({
          fn: expiryDigest,
          input: { household: inp("household"), items: inp("items"), days: inp("days"), note: c.text(TEST_NOTE) },
          as: "digest",
        }),
        s.update_var("subject", withFilters(c.text("[test] "), fl.concat(ref("digest.subject")))),
        s.update_var("message", ref("digest.message")),
      ],
    }),
  ],
  response: { subject: ref("subject"), message: ref("message") },
  tests: [
    {
      name: "nothing due",
      input: { household: c.text("home"), items: c.array([]), days: c.int(EXPIRY_WINDOW_DAYS) },
      expect: [
        expect.to_equal(resp("subject"), c.text("[test] nothing in home going off soon")),
        expect.to_start_with(resp("message"), c.text("Nothing's due in the next 3 days, so a real alert")),
        expect.to_end_with(resp("message"), c.text(TEST_NOTE)),
      ],
    },
    {
      name: "nothing due this week",
      input: { household: c.text("home"), items: c.array([]), days: c.int(WEEKLY_WINDOW_DAYS) },
      expect: [expect.to_contain(resp("message"), c.text("next 7 days"))],
    },
    {
      name: "something due",
      input: {
        household: c.text("home"),
        days: c.int(EXPIRY_WINDOW_DAYS),
        items: c.array([{ name: "milk", location: "fridge", expires_on: "2026-10-10" }]),
      },
      expect: [
        expect.to_equal(resp("subject"), c.text("[test] 1 thing in home going off soon")),
        expect.to_contain(resp("message"), c.text("- milk (fridge), use by 2026-10-10")),
        expect.to_end_with(resp("message"), c.text(TEST_NOTE)),
      ],
    },
  ],
});

export const sendTestAlert = defineFunction({
  name: "send_test_alert",
  description:
    "Emails the household's alert address what an alert would say right now (the next 3 days, or 7 if weekly) without flagging anything, and logs it as a test. 3 per hour per household.",
  input: { household_id: input.int({ required: true }) },
  stack: [
    s.redis.ratelimit({
      key: testAlertLimitKey(inp("household_id")),
      max: c.int(TEST_ALERTS_PER_HOUR),
      ttl: c.int(3600),
      error: c.text("your household has had 3 test alerts this hour, check your inbox"),
    }),
    s.db.get({ table: household, fieldValue: inp("household_id"), as: "h" }),
    guard.found("h", { message: "no such household" }),
    guard.require(cond.notEmpty(ref("h.alert_email")), {
      errorType: "badrequest",
      message: "set an alert email first",
    }),
    s.set_var("days", c.int(EXPIRY_WINDOW_DAYS)),
    s.conditional({
      when: expr(ref("h.alert_frequency"), "=", c.text("weekly")),
      then: [s.update_var("days", c.int(WEEKLY_WINDOW_DAYS))],
    }),
    s.set_var(
      "cutoff",
      withFilters(
        c.now(),
        fl.epochms_add_secs(withFilters(ref("days"), fl.mul(86400))),
        fl.epochms_date("Y-m-d", "UTC"),
      ),
    ),
    s.db.query({
      table: item,
      bind: [{ table: location, as: "loc", where: expr(col("location_id"), "=", col("loc.id")) }],
      where: [
        expr(col("loc.household_id"), "=", inp("household_id")),
        expr(col("quantity"), ">", c.decimal(0)),
        expr(col("expires_on"), "!=", c.null()),
        expr(col("expires_on"), "<=", ref("cutoff")),
      ],
      eval: [{ name: "loc.name", as: "location" }],
      sort: [{ sortBy: "expires_on", dir: "asc" }],
      as: "due",
    }),
    s.function.run({
      fn: testAlertDigest,
      input: { household: ref("h.name"), items: ref("due"), days: ref("days") },
      as: "digest",
    }),
    s.util.send_email({
      service_provider: "xano",
      to: ref("h.alert_email"),
      subject: ref("digest.subject"),
      message: ref("digest.message"),
    }),
    s.db.add({
      table: alertLog,
      row: {
        household_id: inp("household_id"),
        sent_to: ref("h.alert_email"),
        frequency: "test",
        item_count: withFilters(ref("due"), fl.count()),
        subject: ref("digest.subject"),
        message: ref("digest.message"),
        sent_at: c.now(),
      },
      as: "logged",
    }),
  ],
  response: ref("logged"),
});
