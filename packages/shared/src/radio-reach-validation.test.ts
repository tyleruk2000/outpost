/**
 * How close the reach's path loss (`radioPathLossAlong`) comes to published figures, over made-up flat ground. Nobody
 * has measured Outpost's answers in the field yet, so this is the only check there is of the losses themselves: each
 * test holds the model to a reference within a stated tolerance, and where it lands further off than about 8 dB the
 * tolerance says so and why, instead of a constant being bent to fit.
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
import { CLUTTER_HEIGHT_METERS, CLUTTER_SUBURBAN, CLUTTER_URBAN, placeMarginDb, terminalClutterLossDb } from "./radio-clutter.ts";
import { RANGE_RADIOS, radioPathLossAlong, rangeRadio, reachBudgetDb, reachBudgets } from "./radio-reach.ts";

/** The loss at each of `km` over flat ground read every `step` metres, with clutter `clutter` m high everywhere between. */
function flatLoss(input: {
  mhz: number;
  aerial: number;
  station: number;
  clutter: number;
  atAerial?: number;
  km: number[];
  step?: number;
}) {
  const step = input.step ?? 50;
  const distances: number[] = [];
  for (let d = step; d <= 20_000 + 1e-6; d += step) distances.push(d);
  const loss = radioPathLossAlong({
    groundMeters: 0,
    aerialMeters: input.aerial,
    stationMeters: input.station,
    distances,
    heights: distances.map(() => 0),
    frequencyMHz: input.mhz,
    clutterMeters: distances.map(() => input.clutter),
    aerialClutterMeters: input.atAerial ?? input.clutter,
  });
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
  const cases = (km: number[]) =>
    places.flatMap((place) =>
      [433, 868].flatMap((mhz) =>
        flatLoss({ mhz, aerial: 1.5, station: 1.5, clutter: place.clutter, km }).map((model, index) => ({
          what: `${place.name}, ${mhz} MHz, ${km[index]} km`,
          model,
          reference: p1411(mhz, km[index]!, place.urbanDb),
        })),
      ),
    );

  // Measured 21 December 2026, model less reference in dB at 0.5, 1, 2 and 3 km:
  //   suburban 433 MHz  +6.7  +0.7  −5.1   −7.4       urban 433 MHz  +7.5  +1.5  −4.5  −7.9
  //   suburban 868 MHz  +5.1  −0.9  −6.8  −10.1       urban 868 MHz  +5.9   0.0  −5.9  −9.3
  it("is within 8 dB from 0.5 to 2 km", () => {
    // 8 dB is a little over the 7 dB P.1411 gives as the spread of its own measurements from place to place.
    const found = worst(cases([0.5, 1, 2]));
    expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(8);
  });

  it("is within 1.5 dB at 1 km", () => {
    const found = worst(cases([1]));
    expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(1.5);
  });

  it("loses up to 14 dB too much at 250 m: nearer than half a kilometre it is too mean", () => {
    // Outside the 8 dB aimed for, and left so: +11.1 to +13.5 dB at 250 m (and about +20 dB at 100 m, if the
    // measurements' formula holds that near). The loss down to each aerial from the roofs (P.2108-2 §3.1) is the same
    // at any distance, as if every signal had to climb over the buildings at both ends; a few hundred metres apart
    // much of it arrives along the streets and between the buildings. So among buildings a short-range set (PMR446, a
    // Meshtastic node) is given less reach than it probably has.
    const found = worst(cases([0.25]));
    expect(found.difference, found.what).toBeGreaterThan(8);
    expect(found.difference, found.what).toBeLessThanOrEqual(14);
  });

  it("loses up to 10.5 dB too little at 3 km: it falls off with distance more slowly than the measurements", () => {
    // Outside the 8 dB aimed for, and left so. The measured loss grows by 40·log₁₀(d); this model's grows by
    // 20·log₁₀(d) until the Earth's curve is felt, because with both aerials taken up to the roofs (P.2108-2 §3.1)
    // the smooth-Earth term of P.1812 sees them 10 to 15 m above bare ground and adds nothing, while in truth the
    // roofs are the ground the signal skims. P.1812 has no term for that. So it is too hard on a path of half a
    // kilometre and too kind to one of three.
    const found = worst(cases([3]));
    expect(found.difference, found.what).toBeLessThan(0);
    expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(10.5);
  });
});

describe("a mast to an aerial at 1.5 m, against Okumura-Hata", () => {
  const cases = (where: "urban" | "suburban" | "open", masts: number[], km: number[], bands = [150, 450, 900]) =>
    bands.flatMap((mhz) =>
      masts.flatMap((mast) =>
        // The mast stands above the roofs, so no clutter at its own end.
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

  it("is within 10 dB in a town or suburb from a mast of 100 or 200 m", () => {
    // Measured: −9.5 to +5.2 dB, the model mostly the lesser by 2 to 6 dB. Hata's formula is itself a fit to
    // Okumura's curves for one city, good to a few dB there; 10 dB is that and the 8 dB aimed for.
    for (const where of ["urban", "suburban"] as const) {
      const found = worst(cases(where, [100, 200], all));
      expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(10);
    }
  });

  it("is within 8.5 dB in a town or suburb from a mast of 30 m out to 2 km", () => {
    for (const where of ["urban", "suburban"] as const) {
      const found = worst(cases(where, [30], [1, 2]));
      expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(8.5);
    }
  });

  it("loses up to 18 dB too little from a mast of 30 m across 5 to 20 km of unbroken town", () => {
    // Outside the 8 dB aimed for, and left so: −5 to −17.5 dB, worst at 900 MHz and 20 km. The same cause as against
    // P.1411 at 3 km: a signal from a mast only 15 m above the roofs skims them for kilometres, which Hata's
    // measurements include and P.1812's method has no term for. P.1812-8 as written (the handheld left at 1.5 m) was
    // within 6 dB here when tried, and 18 to 24 dB out between two handhelds; the handhelds were put first.
    for (const where of ["urban", "suburban"] as const) {
      const found = worst(cases(where, [30], [5, 10, 20]));
      expect(found.difference, found.what).toBeLessThan(0);
      expect(Math.abs(found.difference), found.what).toBeLessThanOrEqual(18);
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
  it("loses the same whether the ground is read every 10, 50 or 250 m", () => {
    // The loss down to an aerial below the roofs is a formula (P.2108-2 §3.1), not the angle up to the next point of
    // the profile, so it cannot depend on how far away that point is.
    for (const mhz of [145, 433, 868]) {
      for (const clutter of [10, 15]) {
        const km = [0.5, 1, 2, 3, 5, 10];
        const by = [10, 50, 250].map((step) => flatLoss({ mhz, aerial: 1.5, station: 1.5, clutter, km, step }));
        km.forEach((each, index) => {
          const values = by.map((losses) => losses[index]!);
          expect(Math.max(...values) - Math.min(...values), `${mhz} MHz, ${clutter} m, ${each} km`).toBeLessThanOrEqual(0.2);
        });
      }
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

  it("loses what P.2108-2 §3.1 says an aerial at 1.5 m does", () => {
    // By hand from eq. (2a): suburban (10 m) 11.2, 15.6 and 18.6 dB at 145, 433 and 868 MHz; urban (15 m) 14.7, 19.4, 22.4.
    expect(terminalClutterLossDb(145, 10, 1.5)).toBeCloseTo(11.2, 1);
    expect(terminalClutterLossDb(433, 10, 1.5)).toBeCloseTo(15.6, 1);
    expect(terminalClutterLossDb(868, 10, 1.5)).toBeCloseTo(18.6, 1);
    expect(terminalClutterLossDb(145, 15, 1.5)).toBeCloseTo(14.7, 1);
    expect(terminalClutterLossDb(433, 15, 1.5)).toBeCloseTo(19.4, 1);
    expect(terminalClutterLossDb(868, 15, 1.5)).toBeCloseTo(22.4, 1);
    // At or above the clutter, and with none, nothing.
    expect(terminalClutterLossDb(433, 10, 10)).toBe(0);
    expect(terminalClutterLossDb(433, 0, 1.5)).toBe(0);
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
    // A repeater's aerial hears the town in full: 4 dB of its 12 dB over a handheld's aerial on a farm, 9 dB in a town.
    const vhf = rangeRadio("vhf");
    expect(reachBudgetDb(vhf, "repeater", "rural")).toBeCloseTo(148.4, 0);
    expect(reachBudgetDb(vhf, "repeater", "city")).toBeCloseTo(143.4, 0);
  });

  it("allows 9 dB for the place among buildings and 2.4 dB in the open, for 9 places in 10", () => {
    expect(placeMarginDb(433, true)).toBeCloseTo(8.97, 1);
    expect(placeMarginDb(433, false)).toBeCloseTo(2.45, 1);
  });

  it("takes off more for a station among buildings than for one in the open, whatever the radio", () => {
    for (const radio of RANGE_RADIOS) {
      const { budgets, terminalDb } = reachBudgets({ radio, aerialMeters: 1.5, stationMeters: 1.5, aerialKind: 0 });
      expect(budgets[CLUTTER_SUBURBAN]!).toBeLessThan(budgets[0]!);
      expect(budgets[CLUTTER_URBAN]!).toBeLessThan(budgets[CLUTTER_SUBURBAN]!);
      expect(terminalDb[0]).toBe(0);
    }
  });

  it("takes a repeater's aerial on a mast as clear of the roofs round it, and one listed low as among them", () => {
    const radio = rangeRadio("vhf");
    const onMast = reachBudgets({ radio, far: "repeater", aerialMeters: 10, stationMeters: 1.5, aerialKind: CLUTTER_URBAN });
    const low = reachBudgets({ radio, far: "repeater", aerialMeters: 5, stationMeters: 1.5, aerialKind: CLUTTER_URBAN });
    expect(onMast.aerialClutterMeters).toBe(0);
    expect(low.aerialClutterMeters).toBe(15);
    expect(low.budgets[0]!).toBeLessThan(onMast.budgets[0]!);
  });
});
