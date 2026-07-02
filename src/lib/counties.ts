/**
 * The five Illinois counties covered by InvestMap CAP (Chicago metro), keyed by
 * their 3-digit Census county FIPS code. STATE FIPS for Illinois is "17".
 */
export const IL_COUNTY_NAMES: Record<string, string> = {
  "031": "Cook",
  "043": "DuPage",
  "097": "Lake",
  "111": "McHenry",
  "197": "Will",
};

export const IL_COUNTY_FIPS = Object.keys(IL_COUNTY_NAMES);
export const IL_STATE_FIPS = "17";
