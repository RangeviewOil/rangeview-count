// Filled in from Supabase: Project Settings > API.
// The anon key is meant to be public; the database rules decide what it can do.
window.RV_CONFIG = {
  supabaseUrl: "https://tzqewkysnlbsztkfctjx.supabase.co",
  supabaseAnonKey: "PASTE_ANON_KEY_HERE",
  // PINs are 4 digits; this is added on so the login meets Supabase's 6-character minimum.
  pinSuffix: "rv",
  // Bases where every tool also gets Certified / Uncertified.
  certBases: ["Red Deer"],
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
