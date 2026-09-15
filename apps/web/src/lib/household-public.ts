import type { Household, PublicHousehold } from '@/types/database'

/**
 * Strip the parental-lock secrets from a household row before it crosses into a
 * client component.
 *
 * THE BUG THIS EXISTS TO PREVENT. `app/(dashboard)/layout.tsx` fetched the
 * household with `select('*')` and handed the whole row to `HouseholdProvider`,
 * a client component. React serialises client-component props into the RSC
 * payload, so `parental_lock_pin_hash` and `parental_lock_pin_salt` were
 * shipped to the browser on every page load of the dashboard — readable in the
 * network tab, readable in React state, and enough to brute-force a 4-digit PIN
 * offline in 10,000 PBKDF2 evaluations with no server round trip to throttle.
 *
 * Every server component that renders a household into client code must pass it
 * through here. The compiler enforces the rest: `PublicHousehold` omits both
 * columns, so a component that still reads them does not typecheck.
 *
 * Deletion, not overwrite-with-null: a null-valued key still occupies a slot in
 * the serialised payload and still typechecks against `string | null`, which
 * would let a later refactor "restore" the field without anything complaining.
 */
export function toPublicHousehold(household: Household): PublicHousehold {
  const rest: Partial<Household> = { ...household }
  const hadPin = !!rest.parental_lock_pin_hash
  delete rest.parental_lock_pin_hash
  delete rest.parental_lock_pin_salt

  return {
    ...(rest as Omit<
      Household,
      'parental_lock_pin_hash' | 'parental_lock_pin_salt'
    >),
    // The single bit the UI needs: whether to render the lock affordance and
    // prompt for a PIN. Knowing that a lock exists helps no attacker — the
    // header has always shown it.
    parental_lock_enabled: hadPin,
  }
}

/** Array convenience for the household switcher's `allHouseholds` list. */
export function toPublicHouseholds(households: Household[]): PublicHousehold[] {
  return households.map(toPublicHousehold)
}
