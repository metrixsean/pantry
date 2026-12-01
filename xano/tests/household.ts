import { workflowTest, s, c, fl, ref, col, expr, withFilters } from "@xano/sdk";
import { location } from "../tables/location.js";
import { user } from "../tables/user.js";
import { household } from "../tables/household.js";
import { startHousehold, joinHousehold, joinLimitKey, JOIN_ATTEMPTS } from "../functions/household.js";

export const startThenJoinHousehold = workflowTest({
  name: "start a household then join it by invite code",
  stack: [
    s.db.add({
      table: user,
      row: { name: "sam", email: "sam@example.com", password: "correct-horse" },
      as: "sam",
    }),
    s.db.add({
      table: user,
      row: { name: "alex", email: "alex@example.com", password: "battery-staple" },
      as: "alex",
    }),

    s.function.call({ fn: startHousehold, input: { user_id: ref("sam.id"), name: c.text("flat 4") }, as: "house" }),
    s.expect.to_equal({ expr: ref("house.name"), value: c.text("flat 4") }),
    s.expect.to_equal({ expr: withFilters(ref("house.invite_code"), fl.strlen()), value: c.int(8) }),

    s.db.query({ table: location, where: expr(col("household_id"), "=", ref("house.id")), as: "spots" }),
    s.expect.to_equal({ expr: withFilters(ref("spots"), fl.count()), value: c.int(3) }),

    s.db.get({ table: user, fieldValue: ref("sam.id"), as: "sam_after" }),
    s.expect.to_equal({ expr: ref("sam_after.household_id"), value: ref("house.id") }),

    s.redis.del({ key: joinLimitKey(ref("alex.id")) }),
    s.function.call({
      fn: joinHousehold,
      input: {
        user_id: ref("alex.id"),
        invite_code: withFilters(ref("house.invite_code"), fl.upper(), fl.concat(" ")),
      },
      as: "joined",
    }),
    s.expect.to_equal({ expr: ref("joined.id"), value: ref("house.id") }),
    s.db.get({ table: user, fieldValue: ref("alex.id"), as: "alex_after" }),
    s.expect.to_equal({ expr: ref("alex_after.household_id"), value: ref("house.id") }),

    s.expect.to_throw({
      body: [
        s.db.add({ table: user, row: { name: "kit", email: "kit@example.com", password: "hunter22" }, as: "kit" }),
        s.redis.del({ key: joinLimitKey(ref("kit.id")) }),
        s.function.call({ fn: joinHousehold, input: { user_id: ref("kit.id"), invite_code: c.text("nope-nope") } }),
      ],
      exception: c.text("no household with that invite code"),
    }),
  ],
});

const guesser = () => s.db.get({ table: user, fieldName: "email", fieldValue: c.text("guess@example.com"), as: "g" });

export const joinGuessesRunOut = workflowTest({
  name: "invite code guesses run out after five, even for the right code",
  stack: [
    s.db.add({ table: household, row: { name: "fort knox", invite_code: "wf-knox" } }),
    s.db.add({
      table: user,
      row: { name: "robin", email: "guess@example.com", password: "lucky-guess" },
      as: "robin",
    }),
    s.redis.del({ key: joinLimitKey(ref("robin.id")) }),

    s.set_var("misses", c.int(0)),
    s.for({
      as: "i",
      count: c.int(JOIN_ATTEMPTS),
      body: [
        s.try_catch({
          try: [
            s.function.call({ fn: joinHousehold, input: { user_id: ref("robin.id"), invite_code: c.text("wf-nope") } }),
          ],
          catch: [s.update_var("misses", withFilters(ref("misses"), fl.add(1)))],
        }),
      ],
    }),
    s.expect.to_equal({ expr: ref("misses"), value: c.int(JOIN_ATTEMPTS) }),

    s.expect.to_throw({
      body: [
        guesser(),
        s.function.call({ fn: joinHousehold, input: { user_id: ref("g.id"), invite_code: c.text("wf-knox") } }),
      ],
      exception: c.text("too many invite code attempts"),
    }),
    s.db.get({ table: user, fieldValue: ref("robin.id"), as: "robin_after" }),
    s.expect.to_be_null({ expr: ref("robin_after.household_id") }),

    s.redis.del({ key: joinLimitKey(ref("robin.id")) }),
    s.function.call({
      fn: joinHousehold,
      input: { user_id: ref("robin.id"), invite_code: c.text("wf-knox") },
      as: "in",
    }),
    s.expect.to_equal({ expr: ref("in.name"), value: c.text("fort knox") }),
  ],
});
