<script lang="ts">
  import { onMount } from "svelte";
  import Settings from "@lucide/svelte/icons/settings";
  import ShoppingCart from "@lucide/svelte/icons/shopping-cart";

  import * as Card from "$lib/components/ui/card/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import ModeToggle from "$lib/components/mode-toggle.svelte";
  import { addItem, getItems, getLocations, getShopping, type Item, type Location } from "$lib/api";
  import { requireHousehold } from "$lib/session";

  let locations = $state<Location[]>([]);
  let items = $state<Item[]>([]);
  let expiring = $state<Item[]>([]);
  let openShopping = $state(0);
  let error = $state("");

  let name = $state("");
  let quantity = $state(1);
  let unit = $state("");
  let expiresOn = $state("");
  let locationId = $state<number | undefined>();

  const field = "border-input bg-background rounded-md border px-3 py-2 text-sm";

  function locationName(id: number) {
    return locations.find((l) => l.id === id)?.name ?? "?";
  }

  function getExpiringCountForLocation(locationId: number): number {
    return expiring.filter((item) => item.location_id === locationId).length;
  }

  function getTotalCountForLocation(locationId: number): number {
    return items.filter((item) => item.location_id === locationId).length;
  }

  async function load() {
    try {
      const [locs, all, soon, shopping] = await Promise.all([
        getLocations(),
        getItems(),
        getItems({ expiring_within: 3 }),
        getShopping(),
      ]);
      [locations, items, expiring] = [locs, all, soon];
      openShopping = shopping.filter((s) => !s.done).length;
      locationId ??= locations[0]?.id;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (locationId === undefined) return;
    try {
      await addItem({
        name,
        quantity,
        location_id: locationId,
        unit: unit || undefined,
        expires_on: expiresOn || null,
      });
      name = unit = expiresOn = "";
      quantity = 1;
      await load();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  onMount(async () => {
    try {
      if (await requireHousehold()) await load();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  });
</script>

<main class="mx-auto flex min-h-screen max-w-2xl flex-col gap-4 p-8">
  <div class="flex items-center justify-between">
    <h1 class="text-3xl font-semibold tracking-tight">pantry</h1>
    <div class="flex items-center gap-1">
      <Button variant="ghost" size="icon" href="/shopping" aria-label="Shopping list" class="relative">
        <ShoppingCart />
        {#if openShopping > 0}
          <span
            class="bg-primary text-primary-foreground absolute -top-1 -right-1 rounded-full px-1.5 text-[10px] leading-4"
          >
            {openShopping}
          </span>
        {/if}
      </Button>
      <Button variant="ghost" size="icon" href="/settings" aria-label="Settings">
        <Settings />
      </Button>
      <ModeToggle />
    </div>
  </div>

  {#if error}
    <p class="text-destructive text-sm">{error}</p>
  {/if}

  <div class="grid grid-cols-3 gap-3">
    {#each locations as loc (loc.id)}
      <a href="/locations/{loc.id}" class="rounded-xl">
        <Card.Root class="hover:bg-accent h-full transition-colors">
          <Card.Content class="pt-6">
            <div class="flex flex-col gap-2">
              <p class="font-semibold text-sm">{loc.name}</p>
              {#if getExpiringCountForLocation(loc.id) > 0}
                <p class="text-destructive text-xs">{getExpiringCountForLocation(loc.id)} expiring soon</p>
              {/if}
              <p class="text-muted-foreground text-xs">{getTotalCountForLocation(loc.id)} total</p>
            </div>
          </Card.Content>
        </Card.Root>
      </a>
    {/each}
  </div>

  {#if expiring.length > 0}
    <Card.Root>
      <Card.Header>
        <Card.Title>use these up</Card.Title>
        <Card.Description>going off in the next 3 days</Card.Description>
      </Card.Header>
      <Card.Content>
        <ul class="divide-border divide-y">
          {#each expiring as item (item.id)}
            <li class="flex items-baseline justify-between py-2">
              <span>{item.name}</span>
              <span class="text-muted-foreground text-sm">
                {locationName(item.location_id)} ·
                <span class="text-destructive">{item.expires_on}</span>
              </span>
            </li>
          {/each}
        </ul>
      </Card.Content>
    </Card.Root>
  {/if}

  <Card.Root>
    <Card.Header>
      <Card.Title>in stock</Card.Title>
      <Card.Description>soonest to expire first</Card.Description>
    </Card.Header>
    <Card.Content>
      {#if items.length === 0}
        <p class="text-muted-foreground text-sm">nothing here yet</p>
      {:else}
        <ul class="divide-border divide-y">
          {#each items as item (item.id)}
            <li class="flex items-baseline justify-between py-2">
              <span>{item.name}</span>
              <span class="text-muted-foreground text-sm">
                {item.quantity} {item.unit} · {locationName(item.location_id)}
                {#if item.expires_on}·
                  <span class={item.expiring ? "text-destructive" : ""}>{item.expires_on}</span>
                {/if}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </Card.Content>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title>add an item</Card.Title>
    </Card.Header>
    <form onsubmit={submit}>
      <Card.Content class="grid grid-cols-2 gap-3">
        <input class={field} placeholder="name" required bind:value={name} />
        <select class={field} required bind:value={locationId}>
          {#each locations as l (l.id)}
            <option value={l.id}>{l.name}</option>
          {/each}
        </select>
        <input class={field} type="number" min="0" step="any" required bind:value={quantity} />
        <input class={field} placeholder="unit" bind:value={unit} />
        <input class={field} type="date" bind:value={expiresOn} />
      </Card.Content>
      <Card.Footer>
        <Button type="submit" disabled={locationId === undefined}>add</Button>
      </Card.Footer>
    </form>
  </Card.Root>
</main>
