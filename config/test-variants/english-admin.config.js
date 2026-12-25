// A lab whose site is in English and Spanish and whose dashboard is in English: the configuration a newcomer from an English-speaking
// university ends up with after following the README (one study, no declarations, 45-minute sessions).
export default {
  brand: "Harbour Perception Lab",
  org: { group: "Harbour Perception Lab", university: "Northwick University", unit: "Department of Psychology", signature: "Harbour Perception Lab, Northwick University" },
  responsible: "Morgan Reyes",
  contactEmail: "harbour-lab@example.org",
  timeZone: "Europe/London",
  languages: ["en", "es"],
  adminLanguage: "en",
  sessionMinutes: 45,
  slotMinutes: 60,
  defaultTimes: ["10:00", "11:00", "12:00", "14:00", "15:00"],
  place: {
    long: { en: "Room 2.14, 12 Quay Road, Northwick", es: "Sala 2.14, 12 Quay Road, Northwick" },
    short: { en: "Room 2.14", es: "Sala 2.14" },
    room: { en: "Room 2.14", es: "sala 2.14" },
  },
  studyName: { en: "reading study", es: "estudio sobre la lectura" },
  twoStudies: false,
  declarations: { epilepsy: false, vestibular: "never" },
  usageCount: false,
};
