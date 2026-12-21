/**
 * Writing repeaters: the statements that add, change and set aside an entry, and what a
 * person typed laid over what was there.
 *
 * The statements are prepared once. Whoever runs them opens the transaction.
 */
import { parseMaidenhead, REPEATER_MODE_IDS, type RepeaterBand, type RepeaterFields, type RepeaterMode } from "@outpost/shared";
import type { AppContext } from "../../core/context.ts";
import { badRequest } from "../../core/errors.ts";
import { type Row, toDto } from "./finding.ts";
import { fieldsOf, precisionOfLocator } from "./formats.ts";
import type { RepeaterInput } from "./service.ts";

const storeModes = (modes: RepeaterMode[]): string =>
  `,${REPEATER_MODE_IDS.filter((mode) => modes.includes(mode)).join(",")},`.replace(",,", ",");

/** The words an entry is found by when typing, lower case. */
function searchTextOf(fields: RepeaterFields): string {
  return [fields.callsign, fields.place, fields.region, fields.country, fields.keeper, fields.channel, fields.locator]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export type RepeaterWriter = ReturnType<typeof createRepeaterWriter>;

export function createRepeaterWriter(sqlite: AppContext["sqlite"]) {
  const insert = sqlite.prepare(
    `INSERT INTO repeaters (id, list_id, source_key, callsign, output_hz, input_hz, band, modes, ctcss_hz, dcs_code, dmr_colour_code,
       talkgroups, access_note, channel, place, region, country, lat, lon, locator, position_precision_m, antenna_m, keeper, status,
       status_text, notes, search_text, source_row, edited_at, removed_at, merged_into, created_at, updated_at)
     VALUES (@id, @listId, @sourceKey, @callsign, @outputHz, @inputHz, @band, @modes, @ctcssHz, @dcsCode, @dmrColourCode,
       @talkgroups, @accessNote, @channel, @place, @region, @country, @lat, @lon, @locator, @positionPrecisionM, @antennaM, @keeper,
       @status, @statusText, @notes, @searchText, @sourceRow, @editedAt, @removedAt, @mergedInto, @now, @now)`,
  );
  /** An entry that is shown: not removed, and not set aside for another. */
  const SHOWN = { removedAt: null, mergedInto: null };
  const setAsideRow = sqlite.prepare("UPDATE repeaters SET removed_at = @now, merged_into = @into, updated_at = @now WHERE id = @id");
  const repoint = sqlite.prepare("UPDATE repeaters SET merged_into = @into WHERE merged_into = @from");

  /**
   * Entries set aside for one that is no longer there come back. This is what makes
   * removing a list safe after a merge: a repeater that was also in another list is
   * shown from that list again.
   */
  function releaseOrphans(): number {
    return sqlite
      .prepare(
        `UPDATE repeaters SET removed_at = NULL, merged_into = NULL, updated_at = ?
         WHERE merged_into IS NOT NULL AND merged_into NOT IN (SELECT id FROM repeaters)`,
      )
      .run(Date.now()).changes;
  }
  const overwrite = sqlite.prepare(
    `UPDATE repeaters SET callsign = @callsign, output_hz = @outputHz, input_hz = @inputHz, band = @band, modes = @modes,
       ctcss_hz = @ctcssHz, dcs_code = @dcsCode, dmr_colour_code = @dmrColourCode, talkgroups = @talkgroups, access_note = @accessNote,
       channel = @channel, place = @place, region = @region, country = @country, lat = @lat, lon = @lon, locator = @locator,
       position_precision_m = @positionPrecisionM, antenna_m = @antennaM, keeper = @keeper, status = @status, status_text = @statusText,
       notes = @notes, search_text = @searchText, source_row = @sourceRow, edited_at = @editedAt, updated_at = @now
     WHERE id = @id`,
  );
  const setSourceRow = sqlite.prepare("UPDATE repeaters SET source_row = ? WHERE id = ?");

  /** The columns of a row for the statements above, from the fields of an entry. */
  function values(fields: RepeaterFields, band: RepeaterBand) {
    return {
      callsign: fields.callsign,
      outputHz: fields.outputHz,
      inputHz: fields.inputHz,
      band,
      modes: storeModes(fields.modes),
      ctcssHz: fields.ctcssHz,
      dcsCode: fields.dcsCode,
      dmrColourCode: fields.dmrColourCode,
      talkgroups: fields.talkgroups,
      accessNote: fields.accessNote,
      channel: fields.channel,
      place: fields.place,
      region: fields.region,
      country: fields.country,
      lat: fields.lat,
      lon: fields.lon,
      locator: fields.locator,
      positionPrecisionM: fields.lat === null ? null : fields.positionPrecisionMeters,
      antennaM: fields.antennaMeters,
      keeper: fields.keeper,
      status: fields.status,
      statusText: fields.statusText,
      notes: fields.notes,
      searchText: searchTextOf(fields),
    };
  }

  /** What a person typed for an entry, laid over what was there, as a whole set of fields. */
  function merge(current: RepeaterFields, patch: Partial<RepeaterInput>): RepeaterFields {
    const next: RepeaterFields = { ...current };
    const text = (value: string | undefined, fallback: string) => (value === undefined ? fallback : value.trim());
    if (patch.callsign !== undefined) next.callsign = patch.callsign.trim().replace(/\s+/g, " ");
    if (patch.outputHz !== undefined) next.outputHz = patch.outputHz;
    if (patch.inputHz !== undefined) next.inputHz = patch.inputHz;
    if (patch.modes !== undefined) next.modes = REPEATER_MODE_IDS.filter((mode) => patch.modes!.includes(mode));
    if (patch.ctcssHz !== undefined) next.ctcssHz = patch.ctcssHz;
    if (patch.dcsCode !== undefined) next.dcsCode = patch.dcsCode;
    if (patch.dmrColourCode !== undefined) next.dmrColourCode = patch.dmrColourCode;
    next.talkgroups = text(patch.talkgroups, current.talkgroups);
    next.accessNote = text(patch.accessNote, current.accessNote);
    next.channel = text(patch.channel, current.channel);
    next.place = text(patch.place, current.place);
    next.region = text(patch.region, current.region);
    next.country = text(patch.country, current.country);
    next.keeper = text(patch.keeper, current.keeper);
    next.notes = text(patch.notes, current.notes);
    if (patch.antennaMeters !== undefined) next.antennaMeters = patch.antennaMeters;
    if (patch.status !== undefined && patch.status !== current.status) {
      next.status = patch.status;
      // The words were the list's; the status is now the person's.
      next.statusText = "";
    }

    // Position: coordinates the person gives are taken as exact; a locator alone places it at the middle of its square.
    const locator = patch.locator === undefined ? undefined : patch.locator.trim().toUpperCase().replace(/\s+/g, "");
    const square = locator ? parseMaidenhead(locator) : null;
    if (locator !== undefined) {
      if (locator && !square) throw badRequest(`“${locator}” is not a Maidenhead locator. One looks like IO83 or IO83QM.`);
      next.locator = square?.locator ?? "";
    }
    const givesPosition = patch.lat !== undefined || patch.lon !== undefined;
    if (givesPosition) {
      const lat = patch.lat === undefined ? current.lat : patch.lat;
      const lon = patch.lon === undefined ? current.lon : patch.lon;
      if ((lat === null) !== (lon === null)) throw badRequest("Give both a latitude and a longitude, or neither.");
      const moved = lat !== current.lat || lon !== current.lon;
      next.lat = lat;
      next.lon = lon;
      if (lat === null) next.positionPrecisionMeters = null;
      else if (moved) next.positionPrecisionMeters = Math.max(0, Math.round(patch.positionPrecisionMeters ?? 0));
    }
    // A new locator with no coordinates beside it is the person saying where it is.
    if (square && !givesPosition && square.locator !== current.locator) next.lat = null;
    if (next.lat === null && square) {
      next.lat = Number(square.lat.toFixed(6));
      next.lon = Number(square.lon.toFixed(6));
      next.positionPrecisionMeters = precisionOfLocator(square);
    }
    if (!next.callsign) throw badRequest("Give the repeater a callsign or a name.");
    return next;
  }

  const fieldsOfRow = (row: Row): RepeaterFields => fieldsOf(toDto(row));

  return { insert, SHOWN, setAsideRow, repoint, releaseOrphans, overwrite, setSourceRow, values, merge, fieldsOfRow };
}
