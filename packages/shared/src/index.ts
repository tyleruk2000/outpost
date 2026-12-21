/**
 * Types and small pure helpers shared by the server and the web app. This package is
 * the API contract: the server builds responses to these shapes and the web app reads
 * them. Nothing here may import Node or browser APIs.
 */
// The household PIN, on a line of its own so that other additions merge cleanly.
export * from "./access.ts";
export * from "./answers.ts";
// Audiobooks, on a line of their own so that other additions merge cleanly.
export * from "./audiobooks.ts";
export * from "./backup.ts";
export * from "./board.ts";
// Bringing in a Calibre library, on a line of its own.
export * from "./calibre.ts";
export * from "./catalog.ts";
// What Explore and the catalogue tool match entries by, on a line of its own.
export * from "./catalog-match.ts";
export * from "./chat.ts";
export * from "./collections.ts";
export * from "./common.ts";
export * from "./compass.ts";
export * from "./contacts.ts";
// The country a point is in, from the Natural Earth boxes, on a line of its own.
export * from "./country-at.ts";
// The languages of each country, from GeoNames, for what Explore suggests: on a line of its own.
export * from "./country-languages.ts";
export * from "./database.ts";
// The device Outpost runs on: its status and its clock, on a line of its own so that other additions merge cleanly.
export * from "./device.ts";
export * from "./documents.ts";
export * from "./downloads.ts";
export * from "./emergency-plans.ts";
export * from "./emergency-templates.ts";
export * from "./encryption.ts";
// Taking everything out (Settings), on a line of its own so that other additions merge cleanly.
export * from "./export-all.ts";
export * from "./games.ts";
// The garden calendar and the record of sowings, on a line of its own so that other additions merge cleanly.
export * from "./garden.ts";
export * from "./heard.ts";
// Passages marked in library documents, on a line of its own.
export * from "./highlights.ts";
export * from "./home-place.ts";
// The household book (Preparedness), on a line of its own so that other additions merge cleanly.
export * from "./household-book.ts";
// The household's papers (medical sheets, keeping in touch, grab cards, the binder), on a line of their own.
export * from "./household-papers.ts";
// Households and people (several households, one current), on a line of its own so that other additions merge cleanly.
export * from "./households.ts";
export * from "./https.ts";
export * from "./imagery.ts";
export * from "./imports.ts";
export * from "./kept.ts";
export * from "./kiwix.ts";
export * from "./learning.ts";
export * from "./links.ts";
export * from "./locator.ts";
export * from "./manage.ts";
export * from "./map-data.ts";
export * from "./map-places.ts";
export * from "./maps.ts";
export * from "./merge.ts";
export * from "./mesh.ts";
export * from "./meshtastic-regions.ts";
export * from "./model-choice.ts";
export * from "./model-trials.ts";
export * from "./morse/index.ts";
export * from "./morse.ts";
export * from "./network.ts";
export * from "./notes.ts";
export * from "./nuclear.ts";
export * from "./nuclear-effects.ts";
export * from "./os-names.ts";
export * from "./portable.ts";
export * from "./power.ts";
export * from "./power-devices.ts";
export * from "./power-devices-data.ts";
export * from "./propagation.ts";
export * from "./propagation-coverage.ts";
export * from "./propagation-p533.ts";
export * from "./propagation-plans.ts";
export * from "./radio.ts";
export * from "./radio-frequencies.ts";
// Radio licences, band plans by country and satellite tracking, on lines of their own.
export * from "./radio-licence.ts";
export * from "./radio-licence-doc.ts";
export * from "./radio-licence-statements.ts";
export * from "./radio-licences/index.ts";
export * from "./radio-licences.ts";
export * from "./radio-observations.ts";
export * from "./radio-range.ts";
// Where a named radio would still reach, graded by strength, beside the strict line of sight: on a line of its own.
export * from "./radio-reach.ts";
// The ration calculator under Tools, on a line of its own.
export * from "./rations.ts";
export * from "./reader-marks.ts";
// Readiness (the log of events, routine checks, the offline drill), on a line of its own.
export * from "./readiness.ts";
export * from "./recommended-models.ts";
export * from "./reference-layers.ts";
export * from "./repeaters.ts";
export * from "./retrieval.ts";
export * from "./roads.ts";
export * from "./route-finder.ts";
export * from "./satellites.ts";
export * from "./search.ts";
export * from "./semantic.ts";
// The names of the live events, on a line of their own so that other additions merge cleanly.
export * from "./server-events.ts";
export * from "./setup-guide.ts";
export * from "./shares.ts";
export * from "./storage.ts";
// Street names read from a country's OpenStreetMap source file for place search, on a line of its own.
export * from "./street-names.ts";
// Streets for routes (the optional Valhalla add-on), on a line of its own.
export * from "./streets.ts";
// The sun's day and position, on a line of its own so that other additions merge cleanly.
export * from "./sun.ts";
export * from "./supplies.ts";
export * from "./supplies-energy.ts";
export * from "./system.ts";
// Tasks: background jobs in words, and one job's details, on a line of their own.
export * from "./tasks.ts";
// Heights from terrain tiles and an aerial's viewshed, read alike on the server and on a phone out of reach.
export * from "./terrain-sampler.ts";
// Tide predictions from harmonic constants, on a line of their own.
export * from "./tides.ts";
export * from "./tools.ts";
// UTM, UPS and MGRS, on a line of their own.
export * from "./update.ts";
export * from "./utm.ts";
export * from "./viewshed.ts";
export * from "./walk-reach.ts";
export * from "./weather.ts";
export * from "./weather-alerts.ts";
export * from "./weather-rivers.ts";
export * from "./weather-zambretti.ts";
export * from "./webp-lossless.ts";
export * from "./webpages.ts";
export * from "./wmm.ts";
export * from "./xml.ts";
