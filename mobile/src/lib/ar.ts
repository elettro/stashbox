/**
 * AR scanner. The bare https://ar.stashbox.com/ address is the shared
 * Elettro AR scanner: it loads every brand listed in its domains.json
 * "_scan" list (Stashbox, Elettro, SolarMeister, Neckermann Strom today), so
 * every published AR cover works. New brands added there work with no app
 * update. A brand path such as /stashbox would scan that brand only.
 */
export const AR_SCANNER_URL = 'https://ar.stashbox.com/';
