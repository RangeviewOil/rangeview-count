// Filled in from Supabase: Project Settings > API.
// The anon key is meant to be public; the database rules decide what it can do.
window.RV_CONFIG = {
  supabaseUrl: "SUPABASE_URL",
  supabaseAnonKey: "SUPABASE_ANON_KEY",
  // PINs are 4 digits; this is added on so the login meets Supabase's 6-character minimum.
  pinSuffix: "rv",
  bases: ["Red Deer", "Virden", "Carnduff", "Grande Prairie", "Other"],
  // The places tools can be. Crews tap one; "Other" lets them type a name.
  spots: ["Racks", "Shop floor", "Mezzanine", "Sea can", "Truck / trailer", "Yard", "Repair / salvage pile", "Office", "Other"],
  // Shown on the home screen.
  alsoCheck: [
    "Sea cans and trailers",
    "Trucks and anything still loaded out",
    "Boxes on the mezzanine",
    "Back corners and under benches",
    "Repair and salvage piles"
  ]
};
