/* Body catalog: systems, bodies, reference data.
 * Everything here is data; adding a body should not require touching other files
 * (except a position provider if it needs a new engine). */
(function (root) {
  'use strict';
  const ORG = (root.ORG = root.ORG || {});

  const AU_KM = 149597870.7;

  // ASSUMPTION (verify): Astronomy Engine positions are treated as well-tested for
  // roughly 1700-2200. Outside that range the app still computes positions but
  // shows an "extrapolated" notice. Pluto in particular is modelled from a table.
  const RECOMMENDED_YEARS = [1700, 2200];

  const systems = [
    { id: 'solar',  name: 'Solar system (Sun-centred)',     centerName: 'Sun',     centerColor: '#ffd36b' },
    { id: 'jovian', name: 'Jovian moons (Jupiter-centred)', centerName: 'Jupiter', centerColor: '#d9a066' },
  ];

  // periodDays: sidereal period, used only to propose cycle candidates and for the
  // ideal-circle model. Real positions always come from the engine.
  // a: semi-major axis in AU (ideal-circle radius, map ring radius).
  const bodies = [
    { id: 'mercury', name: 'Mercury', system: 'solar', group: 'Planets', engine: 'ae', ae: 'Mercury', periodDays: 87.969,   a: 0.38710, color: '#b9b9b9' },
    { id: 'venus',   name: 'Venus',   system: 'solar', group: 'Planets', engine: 'ae', ae: 'Venus',   periodDays: 224.701,  a: 0.72333, color: '#f0cf8e' },
    { id: 'earth',   name: 'Earth',   system: 'solar', group: 'Planets', engine: 'ae', ae: 'Earth',   periodDays: 365.256,  a: 1.00000, color: '#4fa3ff' },
    { id: 'mars',    name: 'Mars',    system: 'solar', group: 'Planets', engine: 'ae', ae: 'Mars',    periodDays: 686.980,  a: 1.52366, color: '#e0613f' },
    { id: 'jupiter', name: 'Jupiter', system: 'solar', group: 'Planets', engine: 'ae', ae: 'Jupiter', periodDays: 4332.589, a: 5.20336, color: '#d9a066' },
    { id: 'saturn',  name: 'Saturn',  system: 'solar', group: 'Planets', engine: 'ae', ae: 'Saturn',  periodDays: 10759.22, a: 9.53707, color: '#ead6a6' },
    { id: 'uranus',  name: 'Uranus',  system: 'solar', group: 'Planets', engine: 'ae', ae: 'Uranus',  periodDays: 30688.5,  a: 19.1912, color: '#7fd8e6' },
    { id: 'neptune', name: 'Neptune', system: 'solar', group: 'Planets', engine: 'ae', ae: 'Neptune', periodDays: 60182,    a: 30.0690, color: '#4d6fff' },
    { id: 'pluto',   name: 'Pluto',   system: 'solar', group: 'Dwarf planets', engine: 'ae', ae: 'Pluto', periodDays: 90560,  a: 39.482,  color: '#c9b3a3' },

    { id: 'io',       name: 'Io',       system: 'jovian', group: 'Moons', engine: 'aejm', ae: 'io',       periodDays: 1.769138,  a: 421700 / AU_KM,  color: '#f2d95c' },
    { id: 'europa',   name: 'Europa',   system: 'jovian', group: 'Moons', engine: 'aejm', ae: 'europa',   periodDays: 3.551181,  a: 671034 / AU_KM,  color: '#cfe3f2' },
    { id: 'ganymede', name: 'Ganymede', system: 'jovian', group: 'Moons', engine: 'aejm', ae: 'ganymede', periodDays: 7.154553,  a: 1070412 / AU_KM, color: '#b8aea4' },
    { id: 'callisto', name: 'Callisto', system: 'jovian', group: 'Moons', engine: 'aejm', ae: 'callisto', periodDays: 16.689017, a: 1882709 / AU_KM, color: '#8d7f75' },
  ];
  bodies.forEach(function (b) { b.window = { recommended: RECOMMENDED_YEARS }; b.tier = 'A'; });

  const byId = {};
  bodies.forEach(function (b) { byId[b.id] = b; });
  const sysById = {};
  systems.forEach(function (s) { sysById[s.id] = s; });

  function yearOf(ms) { return new Date(ms).getUTCFullYear(); }

  /* Returns a warning string if [t0, t1] leaves the recommended window of any listed body. */
  function windowWarning(list, t0, t1) {
    const y0 = yearOf(t0), y1 = yearOf(t1);
    const bad = list.filter(function (b) {
      const w = b.window.recommended;
      return y0 < w[0] || y1 > w[1];
    });
    if (!bad.length) return null;
    const w = bad[0].window.recommended;
    return 'These dates fall outside ' + w[0] + '\u2013' + w[1] + ', the range this app treats as well-tested for ' +
      bad.map(function (b) { return b.name; }).join(' and ') + '. Positions there are extrapolated and less certain.';
  }

  ORG.catalog = {
    systems: systems,
    bodies: bodies,
    body: function (id) { return byId[id] || null; },
    system: function (id) { return sysById[id] || null; },
    bodiesIn: function (sysId) { return bodies.filter(function (b) { return b.system === sysId; }); },
    windowWarning: windowWarning,
    AU_KM: AU_KM,
  };
})(typeof window !== 'undefined' ? window : globalThis);
