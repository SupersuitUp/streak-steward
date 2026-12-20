// How an app says which kind of streak it counts. each-and-together: a streak per person and one
// together, in the phone's own day. household: one count for everyone who shares, in one time zone,
// from a start date, with an optional free skip per Monday-to-Sunday week. `graceDays: 1` on either
// holds one missed day open through the whole next day.
export type HouseholdStreakRule = { kind: 'household'; timeZone: string; since: string; freeSkipsPerWeek: 0 | 1; graceDays?: 0 | 1 }
export type StreakRule = { kind: 'each-and-together'; graceDays?: 0 | 1 } | HouseholdStreakRule
