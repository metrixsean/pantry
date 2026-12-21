import { workflowTest, s, c, fl, ref, col, expr, withFilters } from "@xano/sdk";
import { household } from "../tables/household.js";
import { location } from "../tables/location.js";
import { item } from "../tables/item.js";
import { alertLog } from "../tables/alert_log.js";
import { shoppingEntry } from "../tables/shopping_entry.js";
import { checkExpiringItems, sendTestAlert, testAlertLimitKey, TEST_ALERTS_PER_HOUR } from "../functions/expiry.js";

const daysFromNow = (days: number) =>
  withFilters(c.now(), fl.epochms_add_secs(days * 86400), fl.epochms_date("Y-m-d", "UTC"));

export const expiryCheckFlagsOnce = workflowTest({
  name: "expiry check flags each item once",
  stack: [
    s.db.add({
      table: household,
      row: { name: "test house", invite_code: "wf-expiry", alert_email: "kitchen@example.com" },
      as: "house",
    }),
    s.db.add({ table: location, row: { name: "fridge", household_id: ref("house.id") }, as: "fridge" }),
    s.set_var("tomorrow", daysFromNow(1)),
    s.set_var("next_month", daysFromNow(30)),
    s.db.add({
      table: item,
      row: { name: "milk", location_id: ref("fridge.id"), quantity: 1, expires_on: ref("tomorrow") },
      as: "milk",
    }),
    s.db.add({
      table: item,
      row: { name: "empty jam jar", location_id: ref("fridge.id"), quantity: 0, expires_on: ref("tomorrow") },
      as: "jam",
    }),
    s.db.add({
      table: item,
      row: {
        name: "restocked cheese",
        location_id: ref("fridge.id"),
        quantity: 2,
        expires_on: ref("next_month"),
        expiring: true,
      },
      as: "cheese",
    }),

    s.function.call({ fn: checkExpiringItems, as: "first" }),
    s.expect.to_equal({ expr: ref("first.flagged"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("first.cleared"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("first.emailed"), value: c.int(1) }),

    s.db.query({
      table: alertLog,
      where: expr(col("household_id"), "=", ref("house.id")),
      as: "logged",
    }),
    s.expect.to_equal({ expr: withFilters(ref("logged"), fl.count()), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("logged.0.item_count"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("logged.0.frequency"), value: c.text("daily") }),
    s.expect.to_contain({ expr: ref("logged.0.message"), value: c.text("milk") }),

    s.db.get({ table: item, fieldValue: ref("milk.id"), as: "milk_after" }),
    s.expect.to_be_true({ expr: ref("milk_after.expiring") }),
    s.db.get({ table: item, fieldValue: ref("jam.id"), as: "jam_after" }),
    s.expect.to_be_false({ expr: ref("jam_after.expiring") }),
    s.db.get({ table: item, fieldValue: ref("cheese.id"), as: "cheese_after" }),
    s.expect.to_be_false({ expr: ref("cheese_after.expiring") }),

    s.function.call({ fn: checkExpiringItems, as: "second" }),
    s.expect.to_equal({ expr: ref("second.flagged"), value: c.int(0) }),
  ],
});

const listedAs = (name: string, as: string) =>
  s.db.query({
    table: shoppingEntry,
    where: [
      expr(col("household_id"), "=", ref("house.id")),
      expr(col("name"), "=", c.text(name)),
      expr(col("done"), "=", c.bool(false)),
    ],
    as,
  });

export const emptyItemsListedOnce = workflowTest({
  name: "empty items land on the shopping list once",
  stack: [
    s.db.add({ table: household, row: { name: "empty house", invite_code: "wf-empty" }, as: "house" }),
    s.db.add({ table: location, row: { name: "pantry", household_id: ref("house.id") }, as: "pantry" }),
    s.db.add({ table: item, row: { name: "flour", location_id: ref("pantry.id"), quantity: 0 } }),
    s.db.add({ table: item, row: { name: "sugar", location_id: ref("pantry.id"), quantity: 0 } }),
    s.db.add({ table: item, row: { name: "eggs", location_id: ref("pantry.id"), quantity: 0 } }),
    s.db.add({ table: item, row: { name: "rice", location_id: ref("pantry.id"), quantity: 3 } }),
    s.db.add({ table: shoppingEntry, row: { name: "sugar", household_id: ref("house.id") } }),
    s.db.add({ table: shoppingEntry, row: { name: "eggs", household_id: ref("house.id"), done: true } }),

    s.function.call({ fn: checkExpiringItems, as: "first" }),
    s.function.call({ fn: checkExpiringItems, as: "second" }),

    listedAs("flour", "flour"),
    s.expect.to_equal({ expr: withFilters(ref("flour"), fl.count()), value: c.int(1) }),
    listedAs("sugar", "sugar"),
    s.expect.to_equal({ expr: withFilters(ref("sugar"), fl.count()), value: c.int(1) }),
    listedAs("eggs", "eggs"),
    s.expect.to_equal({ expr: withFilters(ref("eggs"), fl.count()), value: c.int(1) }),
    listedAs("rice", "rice"),
    s.expect.to_equal({ expr: withFilters(ref("rice"), fl.count()), value: c.int(0) }),
  ],
});

export const testAlertFlagsNothing = workflowTest({
  name: "a test alert lists what's due without flagging it",
  stack: [
    s.db.add({
      table: household,
      row: { name: "test house", invite_code: "wf-test-alert", alert_email: "kitchen@example.com" },
      as: "house",
    }),
    s.db.add({ table: location, row: { name: "fridge", household_id: ref("house.id") }, as: "fridge" }),
    s.set_var("tomorrow", daysFromNow(1)),
    s.db.add({
      table: item,
      row: { name: "milk", location_id: ref("fridge.id"), quantity: 1, expires_on: ref("tomorrow") },
      as: "milk",
    }),
    s.db.add({
      table: item,
      row: { name: "feta", location_id: ref("fridge.id"), quantity: 1, expires_on: daysFromNow(5) },
    }),
    s.db.add({
      table: item,
      row: { name: "yoghurt", location_id: ref("fridge.id"), quantity: 0, expires_on: ref("tomorrow") },
    }),
    s.db.add({ table: household, row: { name: "next door", invite_code: "wf-next-door" }, as: "next_door" }),
    s.db.add({ table: location, row: { name: "fridge", household_id: ref("next_door.id") }, as: "their_fridge" }),
    s.db.add({
      table: item,
      row: { name: "ham", location_id: ref("their_fridge.id"), quantity: 1, expires_on: ref("tomorrow") },
    }),

    s.redis.del({ key: testAlertLimitKey(ref("house.id")) }),
    s.function.call({ fn: sendTestAlert, input: { household_id: ref("house.id") }, as: "daily" }),
    s.expect.to_equal({ expr: ref("daily.frequency"), value: c.text("test") }),
    s.expect.to_equal({ expr: ref("daily.item_count"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("daily.subject"), value: c.text("[test] 1 thing in test house going off soon") }),
    s.expect.to_contain({ expr: ref("daily.message"), value: c.text("- milk (fridge)") }),
    s.db.get({ table: alertLog, fieldValue: ref("daily.id"), as: "daily_stored" }),
    s.expect.to_equal({ expr: ref("daily_stored.message"), value: ref("daily.message") }),
    s.db.get({ table: item, fieldValue: ref("milk.id"), as: "milk_after" }),
    s.expect.to_be_false({ expr: ref("milk_after.expiring") }),

    s.db.edit({ table: household, fieldValue: ref("house.id"), row: { alert_frequency: "weekly" } }),
    s.function.call({ fn: sendTestAlert, input: { household_id: ref("house.id") }, as: "weekly" }),
    s.expect.to_equal({ expr: ref("weekly.item_count"), value: c.int(2) }),

    s.db.add({
      table: household,
      row: { name: "quiet house", invite_code: "wf-quiet", alert_email: "quiet@example.com" },
      as: "quiet",
    }),
    s.redis.del({ key: testAlertLimitKey(ref("quiet.id")) }),
    s.function.call({ fn: sendTestAlert, input: { household_id: ref("quiet.id") }, as: "nothing" }),
    s.expect.to_equal({ expr: ref("nothing.item_count"), value: c.int(0) }),
    s.expect.to_equal({ expr: ref("nothing.subject"), value: c.text("[test] nothing in quiet house going off soon") }),
    s.expect.to_start_with({ expr: ref("nothing.message"), value: c.text("Nothing's due in the next 3 days") }),
    s.db.get({ table: alertLog, fieldValue: ref("nothing.id"), as: "nothing_stored" }),
    s.expect.to_start_with({ expr: ref("nothing_stored.message"), value: c.text("Nothing's due in the next 3 days") }),

    s.db.query({ table: alertLog, where: expr(col("household_id"), "=", ref("house.id")), as: "logged" }),
    s.expect.to_equal({ expr: withFilters(ref("logged"), fl.count()), value: c.int(2) }),

    s.expect.to_throw({
      body: [
        s.db.add({ table: household, row: { name: "no email", invite_code: "wf-no-email" }, as: "h" }),
        s.redis.del({ key: testAlertLimitKey(ref("h.id")) }),
        s.function.call({ fn: sendTestAlert, input: { household_id: ref("h.id") } }),
      ],
      exception: c.text("set an alert email first"),
    }),
  ],
});

export const testAlertsRunOut = workflowTest({
  name: "test alerts run out after three an hour, per household",
  stack: [
    s.db.add({
      table: household,
      row: { name: "chatty house", invite_code: "wf-chatty", alert_email: "chatty@example.com" },
      as: "house",
    }),
    s.db.add({
      table: household,
      row: { name: "next door", invite_code: "wf-chatty-next", alert_email: "next@example.com" },
      as: "next_door",
    }),
    s.redis.del({ key: testAlertLimitKey(ref("house.id")) }),
    s.redis.del({ key: testAlertLimitKey(ref("next_door.id")) }),

    s.for({
      as: "i",
      count: c.int(TEST_ALERTS_PER_HOUR),
      body: [s.function.call({ fn: sendTestAlert, input: { household_id: ref("house.id") } })],
    }),
    s.expect.to_throw({
      body: [
        s.db.get({ table: household, fieldName: "invite_code", fieldValue: c.text("wf-chatty"), as: "h" }),
        s.function.call({ fn: sendTestAlert, input: { household_id: ref("h.id") } }),
      ],
      exception: c.text("your household has had 3 test alerts this hour"),
    }),
    s.db.query({ table: alertLog, where: expr(col("household_id"), "=", ref("house.id")), as: "logged" }),
    s.expect.to_equal({ expr: withFilters(ref("logged"), fl.count()), value: c.int(TEST_ALERTS_PER_HOUR) }),

    s.function.call({ fn: sendTestAlert, input: { household_id: ref("next_door.id") }, as: "theirs" }),
    s.expect.to_equal({ expr: ref("theirs.frequency"), value: c.text("test") }),

    s.redis.del({ key: testAlertLimitKey(ref("house.id")) }),
    s.function.call({ fn: sendTestAlert, input: { household_id: ref("house.id") }, as: "again" }),
    s.expect.to_equal({ expr: ref("again.frequency"), value: c.text("test") }),
  ],
});
