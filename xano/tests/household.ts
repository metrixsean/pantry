import { workflowTest, s, c, fl, ref, col, expr, withFilters } from "@xano/sdk";
import { location } from "../tables/location.js";
import { user } from "../tables/user.js";
import { household } from "../tables/household.js";
import {
  startHousehold,
  joinHousehold,
  joinLimitKey,
  newInviteCode,
  removeMember,
  JOIN_ATTEMPTS,
} from "../functions/household.js";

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

export const newInviteCodeLocksOldOneOut = workflowTest({
  name: "a new invite code works and the old one doesn't",
  stack: [
    s.db.add({ table: household, row: { name: "leaky house", invite_code: "wf-leaky" }, as: "house" }),
    s.function.call({ fn: newInviteCode, input: { household_id: ref("house.id") }, as: "fresh" }),
    s.expect.to_not_equal({ expr: ref("fresh.invite_code"), value: c.text("wf-leaky") }),
    s.expect.to_equal({ expr: withFilters(ref("fresh.invite_code"), fl.strlen()), value: c.int(8) }),
    s.expect.to_equal({ expr: ref("fresh.name"), value: c.text("leaky house") }),

    s.db.add({
      table: user,
      row: { name: "jo", email: "jo@example.com", password: "new-code-who-dis" },
      as: "jo",
    }),
    s.redis.del({ key: joinLimitKey(ref("jo.id")) }),
    s.function.call({
      fn: joinHousehold,
      input: { user_id: ref("jo.id"), invite_code: ref("fresh.invite_code") },
      as: "joined",
    }),
    s.expect.to_equal({ expr: ref("joined.id"), value: ref("house.id") }),

    s.expect.to_throw({
      body: [
        s.db.add({ table: household, row: { name: "stale house", invite_code: "wf-stale" }, as: "h" }),
        s.function.call({ fn: newInviteCode, input: { household_id: ref("h.id") } }),
        s.db.add({ table: user, row: { name: "lee", email: "lee@example.com", password: "old-news" }, as: "lee" }),
        s.redis.del({ key: joinLimitKey(ref("lee.id")) }),
        s.function.call({ fn: joinHousehold, input: { user_id: ref("lee.id"), invite_code: c.text("wf-stale") } }),
      ],
      exception: c.text("no household with that invite code"),
    }),
  ],
});

export const removeMemberKicksThemOut = workflowTest({
  name: "removing a member leaves them with no household, and only works on your own",
  stack: [
    s.db.add({ table: household, row: { name: "crowded house", invite_code: "wf-crowded" }, as: "house" }),
    s.db.add({
      table: user,
      row: { name: "pat", email: "pat@example.com", password: "i-live-here", household_id: ref("house.id") },
      as: "pat",
    }),
    s.db.add({
      table: user,
      row: { name: "max", email: "max@example.com", password: "ate-the-cheese", household_id: ref("house.id") },
      as: "max",
    }),

    s.function.call({
      fn: removeMember,
      input: { household_id: ref("house.id"), user_id: ref("pat.id"), member_id: ref("max.id") },
      as: "gone",
    }),
    s.expect.to_equal({ expr: ref("gone.id"), value: ref("max.id") }),
    s.expect.to_equal({ expr: ref("gone.name"), value: c.text("max") }),
    s.db.get({ table: user, fieldValue: ref("max.id"), as: "max_after" }),
    s.expect.to_be_null({ expr: ref("max_after.household_id") }),
    s.db.get({ table: user, fieldValue: ref("pat.id"), as: "pat_after" }),
    s.expect.to_equal({ expr: ref("pat_after.household_id"), value: ref("house.id") }),

    s.expect.to_throw({
      body: [
        s.db.add({ table: household, row: { name: "solo", invite_code: "wf-solo" }, as: "h" }),
        s.db.add({
          table: user,
          row: { name: "ash", email: "ash@example.com", password: "just-me", household_id: ref("h.id") },
          as: "ash",
        }),
        s.function.call({
          fn: removeMember,
          input: { household_id: ref("h.id"), user_id: ref("ash.id"), member_id: ref("ash.id") },
        }),
      ],
      exception: c.text("you can't remove yourself"),
    }),
    s.expect.to_throw({
      body: [
        s.db.add({ table: household, row: { name: "mine", invite_code: "wf-kick-mine" }, as: "mine" }),
        s.db.add({ table: household, row: { name: "theirs", invite_code: "wf-kick-theirs" }, as: "theirs" }),
        s.db.add({
          table: user,
          row: { name: "me", email: "me@example.com", password: "nosy-neighbour", household_id: ref("mine.id") },
          as: "me",
        }),
        s.db.add({
          table: user,
          row: { name: "them", email: "them@example.com", password: "mind-your-own", household_id: ref("theirs.id") },
          as: "them",
        }),
        s.function.call({
          fn: removeMember,
          input: { household_id: ref("mine.id"), user_id: ref("me.id"), member_id: ref("them.id") },
        }),
      ],
      exception: c.text("no such member"),
    }),
  ],
});
