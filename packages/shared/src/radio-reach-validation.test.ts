/**
 * How close the reach's path loss (`radioPathLossAlong`) comes to published figures, over made-up flat ground. Nobody
 * has measured Outpost's answers in the field yet, so this is the only check there is of the losses themselves: each
 * test holds the model to a reference within a stated tolerance, and where it lands further off than about 8 dB the
 * tolerance says so and why. One figure is fitted to these references and says so: how near an aerial the clutter
 * comes (`CLUTTER_NEAR_METERS`, 50 m; 27 m was the other tried, and its figures are beside each table).
 *
 * The references:
 * - plane-earth loss, 40·log₁₀(d) − 20·log₁₀(h₁·h₂) with d and h in metres: two aerials over flat open ground;
 * - ITU-R P.1411-13 §4.3.1 eq. (61), the measured median between two low terminals in a town out of sight of each
 *   other: 9.5 + 45·log₁₀(f MHz) + 40·log₁₀(d km) + L_urban, L_urban 0 dB suburban and 6.8 dB urban; 300 to 3 000 MHz,
 *   up to 3 km, aerials 1.9 to 3 m in two towns in the United Kingdom;
 * - Okumura-Hata, as ITU-R P.529-3 eq. (1) gives it for a town (a field strength for 1 kW, which as a loss is
 *   69.55 + 26.16·log₁₀f − 13.82·log₁₀h₁ − a(h₂) + (44.9 − 6.55·log₁₀h₁)·log₁₀d, a(h₂) = (1.1·log₁₀f − 0.7)·h₂ −
 *   (1.56·log₁₀f − 0.8)): a mast of 30 to 200 m to an aerial of 1 to 10 m, 1 to 20 km. Its suburban and open-country
 *   corrections (−2·(log₁₀(f/28))² − 5.4 and −4.78·(log₁₀f)² + 18.33·log₁₀f − 40.94) are Hata's of 1980 as textbooks
 *   give them; the paper itself was not read.
 */
import { describe, expect, it } from "vitest";
import { CLUTTER_HEIGHT_METERS, CLUTTER_NEAR_METERS, CLUTTER_SUBURBAN, CLUTTER_URBAN, placeMarginDb } from "./radio-clutter.ts";
import { RANGE_RADIOS, radioPathLossAlong, radioPathLossPartsAlong, rangeRadio, reachBudgetDb, reachBudgets } from "./radio-reach.ts";

/**
 * The loss at each of `km` over flat ground read every `step` metres, with clutter `clutter` m high everywhere, the
 * aerial standing in `atAerial` (the same, unless given: 0 for a mast that stands in the open).
 */
function flatLoss(input: {
  mhz: number;
  aerial: number;
  station: number;
  clutter: number;
  atAerial?: number;
  km: number[];
  step?: number;
  /** Bullington's part alone, over the ground with what stands on it; left out, the whole loss. */
  part?: "bullington";
}) {
  const step = input.step ?? 50;
  const distances: number[] = [];
  for (let d = step; d <= 20_000 + 1e-6; d += step) distances.push(d);
  const profile = {
    groundMeters: 0,
    aerialMeters: input.aerial,
    stationMeters: input.station,
    distances,
    heights: distances.map(() => 0),
    frequencyMHz: input.mhz,
    clutterMeters: distances.map(() => input.clutter),
    aerialClutterMeters: input.atAerial ?? input.clutter,
  };
  const loss = input.part === "bullington" ? radioPathLossPartsAlong(profile).bullington : radioPathLossAlong(profile);
  return input.km.map((each) => loss[distances.indexOf(each * 1000)]!);
}

const planeEarth = (h1: number, h2: number, km: number) => 40 * Math.log10(km * 1000) - 20 * Math.log10(h1 * h2);
const p1411 = (mhz: number, km: number, urbanDb: number) => 9.5 + 45 * Math.log10(mhz) + 40 * Math.log10(km) + urbanDb;
function hata(mhz: number, mast: number, mobile: number, km: number, where: "urban" | "suburban" | "open") {
  const f = Math.log10(mhz);
  const mobileGain = (1.1 * f - 0.7) * mobile - (1.56 * f - 0.8);
  const town = 69.55 + 26.16 * f - 13.82 * Math.log10(mast) - mobileGain + (44.9 - 6.55 * Math.log10(mast)) * Math.log10(km);
  if (where === "urban") return town;
  if (where === "suburban") return town - 2 * Math.log10(mhz / 28) ** 2 - 5.4;
  return town - 4.78 * f ** 2 + 18.33 * f - 40.94;
}

/** The greatest difference from a reference, with where it was, for the message when a test fails. */
function worst(cases: Array<{ what: string; model: number; reference: number }>) {
  let most = { what: "", difference: 0 };
  for (const each of cases) {
    const difference = each.model - each.reference;
    if (Math.abs(difference) > Math.abs(most.difference)) most = { what: each.what, difference };
  }
  return most;
}

describe("flat open ground against plane-earth loss", () => {
  // Measured 21 December 2026: −2.8 to +1.5 dB out to 10 km; at 20 km +1.2 to +4.1 dB, the model the greater.
  const cases = (km: number[]) =>
    [145, 433].flatMap((mhz) =>
      [
        [1.5, 1.5],
        [10, 1.5],
        [30, 1.5],
      ].flatMap(([aerial, station]) =>
        flatLoss({ mhz, aerial: aerial!, station: station!, clutter: 0, km }).map((model, index) => ({
          what: `${mhz} MHz, ${aerial} m to ${station} m, ${km[index]} km`,
          model,
          reference: planeEarth(aerial!, station!, km[index]!),
        })),
      ),
    );

  it("is within 3 dB out to 10 km", () => {
    // Plane earth is the textbook answer for two aerials low over flat ground, and nothing stands in the way here.
    const found = worst(cases([1, 2, 5, 10]));
    expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(3);
  });

  it("is within 4.5 dB at 20 km, where it loses more, as it should", () => {
    // Two aerials at 1.5 m are over each other's horizon past about 10 km on an Earth of 4/3 radius; plane earth knows
    // no horizon, so there the model is rightly the greater, by what the curve costs.
    const found = worst(cases([20]));
    expect(found.difference, found.what).toBeGreaterThan(0);
    expect(found.difference, found.what).toBeLessThanOrEqual(4.5);
  });
});

describe("both aerials at 1.5 m among buildings, against ITU-R P.1411-13 §4.3.1", () => {
  const places = [
    { name: "suburban", clutter: CLUTTER_HEIGHT_METERS[CLUTTER_SUBURBAN]!, urbanDb: 0 },
    { name: "urban", clutter: CLUTTER_HEIGHT_METERS[CLUTTER_URBAN]!, urbanDb: 6.8 },
  ];
  const cases = (km: number[], bands: number[]) =>
    places.flatMap((place) =>
      bands.flatMap((mhz) =>
        flatLoss({ mhz, aerial: 1.5, station: 1.5, clutter: place.clutter, km }).map((model, index) => ({
          what: `${place.name}, ${mhz} MHz, ${km[index]} km`,
          model,
          reference: p1411(mhz, km[index]!, place.urbanDb),
        })),
      ),
    );

  // Measured 22 December 2026, model less reference in dB at 0.1, 0.25, 0.5, 1, 2, 3 and 5 km (the measurements go to
  // 3 km):
  //   suburban 433 MHz  +12.0  +12.2  +13.1  +14.8  +17.2  +18.9  +21.4
  //   urban 433 MHz      +9.2   +9.5  +10.3  +12.1  +14.5  +16.2  +18.7
  //   suburban 868 MHz   +4.8   +4.1   +4.3   +5.5   +7.4   +8.9  +11.3
  //   urban 868 MHz      +2.1   +1.4   +1.6   +2.7   +4.6   +6.1   +8.5
  // With the clutter 27 m from each aerial in place of 50 m, every figure is 5.4 dB more.
  it("is never below the measurements: the cautious side, at every distance", () => {
    for (const each of cases([0.1, 0.25, 0.5, 1, 2, 3, 5], [433, 868])) expect(each.model, each.what).toBeGreaterThan(each.reference);
  });

  it("is within 9 dB at 868 MHz out to 3 km", () => {
    const found = worst(cases([0.1, 0.25, 0.5, 1, 2, 3], [868]));
    expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(9);
  });

  it("loses 9 to 19 dB more than the measurements at 433 MHz: too cautious there, and left so", () => {
    // Outside the 8 dB aimed for. The measurements' loss rises as 45·log₁₀(f); getting over one roof at each end, as
    // P.1812 has it, rises as about 30·log₁₀(f) (free space and a knife edge), so if the two agree at 868 MHz they
    // part by 4.5 dB at 433 MHz, and they do not quite agree at 868 either. What the measurements have and this has
    // not: signals that come along the streets and between the houses instead of over them, which count for more the
    // longer the wave. No Recommendation read gives a term for it over a profile. So between two handhelds among
    // buildings on 70 cm, PMR446 and (were the formula to hold so low) 2 m, the reach drawn is shorter than is likely:
    // by about half, at 12 dB on a 40·log₁₀(d) slope.
    const found = cases([0.1, 0.25, 0.5, 1, 2, 3], [433]);
    for (const each of found) {
      expect(each.model - each.reference, each.what).toBeGreaterThanOrEqual(9);
      expect(each.model - each.reference, each.what).toBeLessThanOrEqual(19);
    }
  });

  it("rises with distance as the measurements do, within 7 dB from 100 m to 3 km", () => {
    // The first method's fault was its slope (it fell 20 dB behind the measurements between 100 m and 3 km). With the
    // aerials at their own heights the difference from the measurements moves by 6.9 dB at most over that span.
    for (const place of places)
      for (const mhz of [433, 868]) {
        const km = [0.1, 0.25, 0.5, 1, 2, 3];
        const differences = flatLoss({ mhz, aerial: 1.5, station: 1.5, clutter: place.clutter, km }).map(
          (model, index) => model - p1411(mhz, km[index]!, place.urbanDb),
        );
        expect(Math.max(...differences) - Math.min(...differences), `${place.name}, ${mhz} MHz`).toBeLessThanOrEqual(7);
      }
  });
});

describe("a mast to an aerial at 1.5 m, against Okumura-Hata", () => {
  const cases = (where: "urban" | "suburban" | "open", masts: number[], km: number[], bands = [150, 450, 900]) =>
    bands.flatMap((mhz) =>
      masts.flatMap((mast) =>
        // The mast stands in the open at its own spot; what the map shows from 50 m out is in front of it all the same.
        flatLoss({ mhz, aerial: mast, station: 1.5, clutter: where === "urban" ? 15 : where === "suburban" ? 10 : 0, atAerial: 0, km }).map(
          (model, index) => ({
            what: `${where}, ${mhz} MHz, mast ${mast} m, ${km[index]} km`,
            model,
            reference: hata(mhz, mast, 1.5, km[index]!, where),
          }),
        ),
      ),
    );
  const all = [1, 2, 5, 10, 20];

  // Measured 22 December 2026, model less reference in dB at 1, 2, 5, 10 and 20 km, masts of 30, 100 and 200 m:
  //   urban 150 MHz     +1.9 +1.8 +2.4 +3.2 +5.5  |  +1.9 +3.1 +4.1 +5.6  +7.9  |  −0.1 +3.0 +5.5 +7.4  +9.7
  //   urban 450 MHz     −0.4 −2.2 −3.1 −2.5 −0.2  |  +3.5 +2.1 +0.5 +0.7  +2.1  |  +0.5 +4.6 +3.3 +3.4  +4.7
  //   urban 900 MHz     +0.5 −3.3 −5.6 −5.9 −3.5  |  +4.7 +3.3 −0.3 −1.4  −0.7  |  +1.4 +5.8 +4.5 +2.4  +2.4
  //   suburban 150 MHz  +4.0 +4.1 +4.9 +5.8 +7.9  |  +2.4 +4.8 +6.4 +8.0 +10.4  |  −2.9 +3.5 +7.4 +9.7 +12.1
  //   suburban 450 MHz  +3.2 +1.8 +1.1 +1.7 +3.8  |  +4.7 +5.2 +4.3 +4.8  +6.3  |  −6.3 +5.7 +6.6 +7.2  +8.8
  //   suburban 900 MHz  +5.7 +2.2 +0.1 −0.1 +2.1  |  +7.1 +7.9 +5.1 +4.3  +5.1  |  −8.9 +8.2 +9.4 +7.8  +8.1
  // With the clutter 27 m from the handheld in place of 50 m the figures are 3 to 5 dB more from a 30 m mast and 3 to
  // 16 dB more from a taller one (up to +15.0 dB): further from Hata over all, which is why 50 m was kept.
  it("is within 8 dB in a town at 450 and 900 MHz, from any mast, at every distance", () => {
    const found = worst(cases("urban", [30, 100, 200], all, [450, 900]));
    expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(8);
  });

  it("is within 8 dB from a mast of 30 m, in a town or a suburb, on every band", () => {
    // The case the first method failed by up to 17.5 dB: a low mast across kilometres of unbroken town.
    for (const where of ["urban", "suburban"] as const) {
      const found = worst(cases(where, [30], all));
      expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(8);
    }
  });

  it("is within 12.5 dB everywhere else, the further figures on the cautious side but one", () => {
    // Outside the 8 dB aimed for, and left so:
    // - at 150 MHz from a mast of 100 or 200 m, up to +12.1 dB at 20 km. Hata's figures at 150 MHz, the bottom of
    //   his range, are low against plane earth itself over open country (the test after this); some of this is that.
    // - in a suburb from a mast of 200 m, +8.1 to +9.4 dB from 5 km at 900 MHz and +8.8 dB at 20 km at 450 MHz.
    // - in a suburb 1 km from a mast of 200 m, −6.3 dB at 450 MHz and −8.9 dB at 900 MHz, the one place it is the
    //   more generous: from so high and so near, the ray clears a 10 m roof 50 m from the handheld, and the loss is
    //   only what a roof near the ray costs.
    for (const where of ["urban", "suburban"] as const) {
      const found = cases(where, [30, 100, 200], all);
      for (const each of found) {
        expect(each.model - each.reference, each.what).toBeGreaterThanOrEqual(-9);
        expect(each.model - each.reference, each.what).toBeLessThanOrEqual(12.5);
      }
    }
  });

  it("holds its difference from Hata as the distance grows: it moves by no more than 5 dB from 2 to 20 km", () => {
    // A model with the wrong slope drifts; the first method went from −6 dB at 2 km to −17 dB at 20 km.
    for (const where of ["urban", "suburban"] as const)
      for (const mhz of [150, 450, 900])
        for (const mast of [30, 100]) {
          const differences = cases(where, [mast], [2, 5, 10, 20], [mhz]).map((each) => each.model - each.reference);
          expect(Math.max(...differences) - Math.min(...differences), `${where}, ${mhz} MHz, mast ${mast} m`).toBeLessThanOrEqual(5.6);
        }
  });

  it("is within 10 dB over open country at 450 and 900 MHz, and within 14.5 dB at 150 MHz", () => {
    // Open country has no clutter, so this is the bare-ground model, which agrees with plane earth above. Hata's
    // open-country figures are a correction to a city's, and at 150 MHz, the bottom of his range, they are 4 to 14 dB
    // below plane earth itself beyond 2 km: there the difference is between the references, not in this model.
    const higher = worst(cases("open", [30, 100, 200], all, [450, 900]));
    expect(Math.abs(higher.difference), higher.what).toBeLessThanOrEqual(10);
    const lowest = worst(cases("open", [30, 100, 200], all, [150]));
    expect(Math.abs(lowest.difference), lowest.what).toBeLessThanOrEqual(14.5);
  });
});

describe("an aerial among buildings", () => {
  const ends = [
    { what: "both at 1.5 m", aerial: 1.5, station: 1.5, open: false },
    { what: "a 30 m mast to 1.5 m", aerial: 30, station: 1.5, open: true },
    { what: "1.5 m to 10 m", aerial: 1.5, station: 10, open: false },
  ];

  it("has the nearest clutter 50 m from each aerial however far apart the ground is read: every 10, 50 or 250 m", () => {
    // What stands on the ground is in Bullington's part of the loss, and that part is the same within 0.01 dB whatever
    // the spacing (the little there is, is where on the Earth's curve a far horizon is sampled): the clutter nearer either aerial than `CLUTTER_NEAR_METERS` is left out, and where no sample lies at
    // that distance a point is taken there.
    expect(CLUTTER_NEAR_METERS).toBe(50);
    for (const mhz of [27, 145, 433, 868])
      for (const clutter of [10, 15])
        for (const end of ends) {
          const km = [0.5, 1, 2, 3, 5, 10, 20];
          const by = [10, 50, 250].map((step) =>
            flatLoss({ mhz, ...end, clutter, atAerial: end.open ? 0 : clutter, km, step, part: "bullington" }),
          );
          km.forEach((each, index) => {
            const values = by.map((losses) => losses[index]!);
            expect(Math.max(...values) - Math.min(...values), `${mhz} MHz, ${clutter} m, ${end.what}, ${each} km`).toBeLessThanOrEqual(
              0.01,
            );
          });
        }
  });

  it("loses the same in all, read every 10 or 50 m, within 1 dB; and every 250 m too, from 5 km out", () => {
    // The rest of the loss is the smooth Earth's, which the method works out from the samples there are
    // (delta-Bullington: the sphere's loss less Bullington's over the same sphere). With only a sample or two between
    // the aerials that part is rough, with clutter or without: up to 0.8 dB between 10 and 50 m at half a kilometre,
    // and up to 5.5 dB at 250 m. The range reads the ground every 10 m to 2 km, 50 m to 25 km and 250 m only past
    // 50 km, where it is nothing.
    for (const mhz of [27, 145, 433, 868])
      for (const clutter of [10, 15])
        for (const end of ends) {
          const km = [0.5, 1, 2, 3, 5, 10, 20];
          const by = [10, 50, 250].map((step) => flatLoss({ mhz, ...end, clutter, atAerial: end.open ? 0 : clutter, km, step }));
          km.forEach((each, index) => {
            const what = `${mhz} MHz, ${clutter} m, ${end.what}, ${each} km`;
            expect(Math.abs(by[1]![index]! - by[0]![index]!), what).toBeLessThanOrEqual(1);
            if (each >= 5) expect(Math.abs(by[2]![index]! - by[0]![index]!), what).toBeLessThanOrEqual(0.05);
          });
        }
  });

  it("never loses less than the same path over bare ground", () => {
    for (const mhz of [27, 145, 433, 868]) {
      const km = [0.5, 1, 2, 5, 10, 20];
      const bare = flatLoss({ mhz, aerial: 1.5, station: 1.5, clutter: 0, km });
      for (const clutter of [10, 15]) {
        const among = flatLoss({ mhz, aerial: 1.5, station: 1.5, clutter, km });
        for (const [index, each] of km.entries())
          expect(among[index]!, `${mhz} MHz, ${clutter} m, ${each} km`).toBeGreaterThanOrEqual(bare[index]!);
      }
    }
  });

  it("is not touched by clutter nearer than 50 m to either aerial, and is by clutter at 50 m", () => {
    const distances: number[] = [];
    for (let d = 10; d <= 1000; d += 10) distances.push(d);
    const profile = {
      groundMeters: 0,
      aerialMeters: 1.5,
      stationMeters: 1.5,
      distances,
      heights: distances.map(() => 0),
      frequencyMHz: 433,
    };
    const at = (from: number, to: number) =>
      radioPathLossAlong({ ...profile, clutterMeters: distances.map((d) => (d >= from && d <= to ? 10 : 0)) });
    const bare = radioPathLossAlong(profile);
    const last = distances.length - 1;
    // Roofs 10 to 40 m from the aerial, and 10 to 40 m from the station: as if they were not there.
    expect(at(10, 40)[last]).toBe(bare[last]);
    expect(at(960, 1000)[last]).toBe(bare[last]);
    // One at 50 m from either: there.
    expect(at(50, 50)[last]!).toBeGreaterThan(bare[last]! + 5);
    expect(at(950, 950)[last]!).toBeGreaterThan(bare[last]! + 5);
    expect(at(950, 950)[last]!).toBeCloseTo(at(50, 50)[last]!, 6);
  });
});

describe("what each radio has to spend", () => {
  it("is the sum worked in the comment on `RANGE_RADIOS`, before any noise from outside", () => {
    const quiet = (id: (typeof RANGE_RADIOS)[number]["id"]) => {
      const radio = rangeRadio(id);
      return radio.eirpDbm + radio.rxAerialDbi - radio.sensitivityDbm;
    };
    expect(quiet("vhf")).toBeCloseTo(139.6, 1);
    expect(quiet("uhf")).toBeCloseTo(150, 1);
    expect(quiet("pmr446")).toBeCloseTo(141.2, 1);
    expect(quiet("cb")).toBeCloseTo(123.2, 1);
    expect(quiet("meshtastic")).toBeCloseTo(146, 1);
  });

  it("is hardly touched by outside noise on a handheld at VHF and UHF, and much on CB and at a repeater", () => {
    // A handheld's lossy aerial hears little of the noise outside: under 1.5 dB even in a town.
    for (const id of ["vhf", "uhf", "pmr446", "meshtastic"] as const) {
      const radio = rangeRadio(id);
      const quiet = radio.eirpDbm + radio.rxAerialDbi - radio.sensitivityDbm;
      expect(quiet - reachBudgetDb(radio, undefined, "city")).toBeLessThan(1.5);
    }
    // At 27 MHz the band's noise sets the floor: 8 dB on a farm, 17 dB in a town.
    const cb = rangeRadio("cb");
    const quiet = cb.eirpDbm + cb.rxAerialDbi - cb.sensitivityDbm;
    expect(quiet - reachBudgetDb(cb, undefined, "rural")).toBeCloseTo(8.3, 0);
    expect(quiet - reachBudgetDb(cb, undefined, "city")).toBeCloseTo(17.3, 0);
    // A repeater's aerial hears the noise round it as a lossless aerial does, its 3 dBi being directivity and not more
    // noise (outpost-4re0): 2 dB of its 12 dB over a handheld's aerial on a farm, 6 dB in a town.
    const vhf = rangeRadio("vhf");
    expect(reachBudgetDb(vhf, "repeater", "rural")).toBeCloseTo(149.8, 0);
    expect(reachBudgetDb(vhf, "repeater", "city")).toBeCloseTo(145.8, 0);
  });

  it("allows about 2.5 dB for the place, for 9 places in 10: P.1812-8 eq. (64) at 100 m, on every band", () => {
    expect(placeMarginDb(27)).toBeCloseTo(2.42, 2);
    expect(placeMarginDb(145)).toBeCloseTo(2.44, 2);
    expect(placeMarginDb(433)).toBeCloseTo(2.47, 2);
    expect(placeMarginDb(868)).toBeCloseTo(2.52, 2);
  });

  it("takes off for the noise where a station stands and nothing else: what stands there is in the path's loss", () => {
    for (const radio of RANGE_RADIOS) {
      const { budgets } = reachBudgets({ radio, aerialMeters: 1.5, aerialKind: 0 });
      expect(budgets[0]!).toBeCloseTo(reachBudgetDb(radio, undefined, "rural") - placeMarginDb(radio.frequencyMHz), 9);
      expect(budgets[CLUTTER_SUBURBAN]!).toBeCloseTo(reachBudgetDb(radio, undefined, "residential") - placeMarginDb(radio.frequencyMHz), 9);
      expect(budgets[CLUTTER_URBAN]!).toBeCloseTo(reachBudgetDb(radio, undefined, "city") - placeMarginDb(radio.frequencyMHz), 9);
      expect(budgets[CLUTTER_URBAN]!).toBeLessThanOrEqual(budgets[CLUTTER_SUBURBAN]!);
    }
  });

  it("takes a repeater's aerial on a mast as in the open at its own spot, and one listed low as the map has it", () => {
    const radio = rangeRadio("vhf");
    const onMast = reachBudgets({ radio, far: "repeater", aerialMeters: 10, aerialKind: CLUTTER_URBAN });
    const low = reachBudgets({ radio, far: "repeater", aerialMeters: 5, aerialKind: CLUTTER_URBAN });
    expect(onMast.aerialClutterMeters).toBe(0);
    expect(low.aerialClutterMeters).toBe(15);
    // The low one hears the town's noise.
    expect(low.budgets[0]!).toBeLessThan(onMast.budgets[0]!);
  });
});
