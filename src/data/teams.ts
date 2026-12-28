import { FormationId, KitColors, PlayerData, Position, SubPosition, TeamData, TeamTactics } from '../game/types';
import { FORMATIONS } from './formations';

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const NAME_POOLS: Record<string, { first: string[]; last: string[] }> = {
  ARG: { first: ['L.', 'J.', 'E.', 'A.', 'N.', 'R.', 'C.', 'M.', 'L.', 'T.', 'G.', 'F.'], last: ['Montiel', 'Romero', 'Fernandez', 'Alvarez', 'MacAllister', 'De Paul', 'Molina', 'Martínez', 'Dybala', 'Correa', 'Paredes', 'Otamendi', 'Tagliafico', 'Lo Celso', 'Gomez', 'Acuña', 'Garnacho', 'Rulli'] },
  FRA: { first: ['K.', 'A.', 'O.', 'T.', 'W.', 'E.', 'J.', 'M.', 'R.', 'B.', 'D.', 'L.'], last: ['Moreau', 'Griezmann', 'Camavinga', 'Tchouameni', 'Saliba', 'Kounde', 'Hernandez', 'Maignan', 'Dembele', 'Kolo Muani', 'Thuram', 'Upamecano', 'Rabiot', 'Pavard', 'Clauss', 'Barcola', 'Zaire', 'Samba'] },
  ESP: { first: ['P.', 'L.', 'R.', 'D.', 'A.', 'N.', 'F.', 'M.', 'U.', 'G.', 'C.', 'I.'], last: ['Navarro', 'Rodri', 'Pedri', 'Olmo', 'Williams', 'Carvajal', 'Laporte', 'Cucurella', 'Simon', 'Morata', 'Ruiz', 'Zubimendi', 'Torres', 'Gavi', 'Merino', 'Normand', 'Grimaldo', 'Raya'] },
  BRA: { first: ['V.', 'R.', 'M.', 'B.', 'L.', 'G.', 'E.', 'A.', 'D.', 'P.', 'C.', 'W.'], last: ['Silva', 'Junior', 'Rodrygo', 'Guimaraes', 'Paqueta', 'Marquinhos', 'Militao', 'Danilo', 'Alisson', 'Raphinha', 'Casemiro', 'Endrick', 'Martinelli', 'Magalhaes', 'Arana', 'Ederson', 'Gomes', 'Savio'] },
  ENG: { first: ['H.', 'J.', 'B.', 'P.', 'D.', 'K.', 'T.', 'M.', 'C.', 'L.', 'O.', 'A.'], last: ['Kane', 'Bellingham', 'Saka', 'Foden', 'Rice', 'Stones', 'Walker', 'Pickford', 'Palmer', 'Trippier', 'Guehi', 'Alexander', 'Watkins', 'Grealish', 'Mainoo', 'Shaw', 'Bowen', 'Ramsdale'] },
  GER: { first: ['J.', 'F.', 'K.', 'I.', 'A.', 'M.', 'N.', 'T.', 'S.', 'L.', 'D.', 'P.'], last: ['Wirtz', 'Musiala', 'Kimmich', 'Kroos', 'Rudiger', 'Tah', 'Raum', 'Neuer', 'Havertz', 'Gundogan', 'Gnabry', 'Sane', 'Schlotterbeck', 'Fullkrug', 'Andrich', 'Mittelstadt', 'Gross', 'Baumann'] },
  POR: { first: ['B.', 'R.', 'J.', 'V.', 'N.', 'D.', 'G.', 'P.', 'A.', 'C.', 'M.', 'F.'], last: ['Fernandes', 'Dias', 'Cancelo', 'Leao', 'Vitinha', 'Mendes', 'Costa', 'Silva', 'Neves', 'Jota', 'Dalot', 'Palhinha', 'Ramos', 'Inacio', 'Pepe', 'Neto', 'Felix', 'Patricio'] },
  NED: { first: ['V.', 'F.', 'C.', 'X.', 'M.', 'T.', 'D.', 'N.', 'J.', 'B.', 'W.', 'S.'], last: ['Van Dijk', 'De Jong', 'Gakpo', 'Simons', 'Dumfries', 'Ake', 'De Ligt', 'Verbruggen', 'Depay', 'Reijnders', 'Koopmeiners', 'Schouten', 'Frimpong', 'Malen', 'Weghorst', 'Gravenberch', 'Timber', 'Flekken'] },
  ITA: { first: ['N.', 'F.', 'A.', 'G.', 'D.', 'L.', 'M.', 'R.', 'S.', 'C.', 'E.', 'B.'], last: ['Barella', 'Chiesa', 'Bastoni', 'Donnarumma', 'Dimarco', 'Di Lorenzo', 'Calafiori', 'Frattesi', 'Tonali', 'Retegui', 'Raspadori', 'Pellegrini', 'Scamacca', 'Buongiorno', 'Jorginho', 'Cristante', 'Mancini', 'Vicario'] },
  BEL: { first: ['K.', 'R.', 'J.', 'A.', 'Y.', 'T.', 'O.', 'L.', 'W.', 'D.', 'M.', 'C.'], last: ['De Bruyne', 'Lukaku', 'Doku', 'Onana', 'Tielemans', 'Castagne', 'Faes', 'Casteels', 'Trossard', 'Openda', 'Carrasco', 'Theate', 'Mangala', 'Bakayoko', 'Debast', 'De Ketelaere', 'Meunier', 'Sels'] },
  CRO: { first: ['L.', 'M.', 'J.', 'A.', 'D.', 'I.', 'N.', 'B.', 'P.', 'K.', 'S.', 'V.'], last: ['Modric', 'Kovacic', 'Gvardiol', 'Brozovic', 'Perisic', 'Kramaric', 'Livakovic', 'Stanisic', 'Sutalo', 'Majer', 'Pasalic', 'Budimir', 'Petkovic', 'Vlasic', 'Sosa', 'Pongracic', 'Sucic', 'Ivusic'] },
  URU: { first: ['F.', 'D.', 'R.', 'J.', 'M.', 'N.', 'S.', 'L.', 'G.', 'B.', 'C.', 'E.'], last: ['Valverde', 'Nunez', 'Araujo', 'Gimenez', 'Ugarte', 'Bentancur', 'De La Cruz', 'Rochet', 'Pellistri', 'Olivera', 'Nandez', 'Vina', 'Suarez', 'Caceres', 'Rodriguez', 'Canobbio', 'Arambarri', 'Mele'] },
  COL: { first: ['J.', 'L.', 'D.', 'R.', 'J.', 'M.', 'C.', 'Y.', 'S.', 'K.', 'N.', 'A.'], last: ['Diaz', 'Rodriguez', 'Lerma', 'Rios', 'Sanchez', 'Lucumi', 'Munoz', 'Vargas', 'Cordoba', 'Arias', 'Cuesta', 'Mojica', 'Uribe', 'Sinisterra', 'Duran', 'Quintero', 'Borre', 'Mier'] },
  USA: { first: ['C.', 'W.', 'T.', 'G.', 'A.', 'J.', 'M.', 'F.', 'B.', 'S.', 'Y.', 'R.'], last: ['Pulisic', 'McKennie', 'Adams', 'Reyna', 'Robinson', 'Dest', 'Ream', 'Turner', 'Balogun', 'Weah', 'Musah', 'Richards', 'Pepi', 'Aaronson', 'Scally', 'Carter-Vickers', 'Sargent', 'Horvath'] },
  MEX: { first: ['S.', 'H.', 'E.', 'C.', 'J.', 'R.', 'L.', 'G.', 'A.', 'O.', 'U.', 'M.'], last: ['Gimenez', 'Lozano', 'Alvarez', 'Vazquez', 'Montes', 'Gallardo', 'Chavez', 'Ochoa', 'Pineda', 'Antuna', 'Sanchez', 'Romo', 'Quiñones', 'Martin', 'Vega', 'Reyes', 'Arteaga', 'Malagon'] },
  CAN: { first: ['A.', 'J.', 'S.', 'T.', 'C.', 'M.', 'I.', 'A.', 'L.', 'D.', 'R.', 'K.'], last: ['Davies', 'David', 'Eustaquio', 'Buchanan', 'Johnston', 'Cornelius', 'Larin', 'Crepeau', 'Kone', 'Shaffelburg', 'Millar', 'Bombito', 'Laryea', 'Osorio', 'Piette', 'Ugbo', 'Bair', 'St. Clair'] },
  JPN: { first: ['T.', 'K.', 'W.', 'D.', 'R.', 'H.', 'A.', 'Y.', 'J.', 'M.', 'S.', 'Z.'], last: ['Kubo', 'Mitoma', 'Endo', 'Kamada', 'Doan', 'Tomiyasu', 'Itakura', 'Suzuki', 'Minamino', 'Ueda', 'Morita', 'Ito', 'Maeda', 'Furuhashi', 'Tanaka', 'Sugawara', 'Machida', 'Osako'] },
  KOR: { first: ['H.', 'K.', 'L.', 'J.', 'S.', 'C.', 'P.', 'Y.', 'W.', 'D.', 'B.', 'M.'], last: ['Son', 'Kim M.J.', 'Lee K.I.', 'Hwang H.C.', 'Hwang I.B.', 'Cho G.S.', 'Jeong W.Y.', 'Jo H.W.', 'Kim J.S.', 'Seol Y.W.', 'Lee J.S.', 'Paik S.H.', 'Yang H.J.', 'Oh H.G.', 'Park Y.W.', 'Kim Y.G.', 'Song M.K.', 'Kim S.G.'] },
  MAR: { first: ['A.', 'H.', 'Y.', 'S.', 'N.', 'B.', 'I.', 'O.', 'M.', 'E.', 'R.', 'Z.'], last: ['Hakimi', 'Ziyech', 'En-Nesyri', 'Amrabat', 'Aguerd', 'Mazraoui', 'Bounou', 'Ounahi', 'Brahim', 'Saiss', 'El Khannouss', 'Adli', 'Ben Seghir', 'Rahimi', 'Ezzalzouli', 'Dari', 'Attiyat', 'Munir'] },
  SEN: { first: ['S.', 'K.', 'I.', 'P.', 'N.', 'E.', 'M.', 'A.', 'L.', 'B.', 'F.', 'C.'], last: ['Mane', 'Koulibaly', 'Sarr', 'Gueye', 'Mendy', 'Jackson', 'Diallo', 'Niakhate', 'Camara', 'Dia', 'Ndiaye', 'Jakobs', 'Sabaly', 'Sarr P.', 'Ciss', 'Dieng', 'Kouyate', 'Dieng S.'] },
  NGA: { first: ['V.', 'A.', 'W.', 'C.', 'S.', 'K.', 'O.', 'F.', 'T.', 'M.', 'I.', 'S.'], last: ['Osimhen', 'Lookman', 'Ndidi', 'Iwobi', 'Chukwueze', 'Bassey', 'Ekong', 'Nwabali', 'Boniface', 'Simon', 'Aina', 'Onyeka', 'Sanusi', 'Ajayi', 'Iheanacho', 'Moffi', 'Aribo', 'Uzoho'] },
  AUS: { first: ['M.', 'H.', 'J.', 'A.', 'C.', 'K.', 'G.', 'R.', 'B.', 'S.', 'L.', 'N.'], last: ['Ryan', 'Souttar', 'Irvine', 'Baccus', 'Goodwin', 'Boyle', 'Duke', 'Behich', 'Rowles', 'Atkinson', 'Metcalfe', 'McGree', 'Leckie', 'Bos', 'Burgess', 'Tilio', 'Yengi', 'Gauci'] },
  // Fictional pool for teams without a dedicated one; each such team draws its own seeded squad from it.
  DEFAULT: {
    first: ['A.', 'M.', 'L.', 'D.', 'S.', 'R.', 'K.', 'J.', 'E.', 'N.', 'P.', 'T.', 'B.', 'C.', 'F.', 'G.', 'H.', 'I.', 'O.', 'V.'],
    last: [
      'Vargas', 'Novak', 'Kovac', 'Petrov', 'Sorensen', 'Lindholm', 'Keller', 'Vance', 'Costa', 'Bauer', 'Marek', 'Olsen',
      'Santos', 'Weber', 'Ferreira', 'Haddad', 'Jansen', 'Berg', 'Moreno', 'Lund', 'Dahl', 'Kral', 'Horvat', 'Nyberg',
      'Varga', 'Mensah', 'Ortega', 'Blom', 'Strand', 'Brandt', 'Duarte', 'Hoffer', 'Ivanic', 'Lagos', 'Mertens', 'Navas',
      'Okafor', 'Pires', 'Quist', 'Rask', 'Sutter', 'Tamas', 'Ulloa', 'Voss', 'Wendt', 'Yilmaz', 'Zeller', 'Aalto',
    ],
  },
};

/**
 * Names for an 18-man squad (index = player slot). Stars keep their names; every other player gets a
 * unique name that never reuses a star's surname. Dedicated pools keep their (initial, surname) pairs in
 * order; teams on the DEFAULT pool get a team-specific seeded draw so rosters differ between teams.
 * Uses its own random stream so player attributes are unaffected.
 */
function generateSquadNames(spec: RawTeamSpec, total: number): string[] {
  const dedicated = Boolean(NAME_POOLS[spec.shortName]);
  const pool = NAME_POOLS[spec.shortName] || NAME_POOLS.DEFAULT;
  const nameRand = seededRand(hashStr(`${spec.id}:names`));
  const stars = spec.stars ?? {};
  const starNames = Object.values(stars).map((s) => s.name);
  const starSurnames = new Set(starNames.map((n) => n.split(' ').slice(1).join(' ')));

  let candidates = pool.last
    .map((last, k) => ({ first: pool.first[k % pool.first.length], last }))
    .filter((c, k, all) => !starSurnames.has(c.last) && all.findIndex((o) => o.last === c.last) === k);
  if (!dedicated) {
    for (let k = candidates.length - 1; k > 0; k--) {
      const r = Math.floor(nameRand() * (k + 1));
      [candidates[k], candidates[r]] = [candidates[r], candidates[k]];
    }
    candidates = candidates.map((c) => ({ ...c, first: pool.first[Math.floor(nameRand() * pool.first.length)] }));
  }

  const used = new Set(starNames);
  const names: string[] = [];
  let next = 0;
  for (let i = 0; i < total; i++) {
    const star = stars[i];
    if (star) {
      names.push(star.name);
      continue;
    }
    let name = '';
    for (let k = 0; k < candidates.length * pool.first.length; k++) {
      const c = candidates[(next + k) % candidates.length];
      const first = k < candidates.length ? c.first : pool.first[(i + k) % pool.first.length];
      const n = `${first} ${c.last}`;
      if (!used.has(n)) {
        name = n;
        next += k + 1;
        break;
      }
    }
    if (!name) name = `${pool.first[i % pool.first.length]} ${pool.last[i % pool.last.length]} ${i + 1}`;
    used.add(name);
    names.push(name);
  }
  return names;
}

interface RawTeamSpec {
  id: string;
  name: string;
  shortName: string;
  category: 'national' | 'club';
  region: string;
  ovr: number;
  budget: number;
  formation: FormationId;
  homeKit: KitColors;
  awayKit: KitColors;
  tactics?: Partial<TeamTactics>;
  stars?: Record<number, { name: string; ovr: number }>;
}

const RAW_TEAMS: RawTeamSpec[] = [
  // === 32 NATIONAL TEAMS (World Cup 2026) ===
  {
    id: 'arg', name: 'Argentina', shortName: 'ARG', category: 'national', region: 'CONMEBOL', ovr: 89, budget: 180, formation: '4-3-3',
    homeKit: { primary: '#75aadb', secondary: '#ffffff', shorts: '#11161d', socks: '#ffffff', gkPrimary: '#20b2aa', gkSecondary: '#0c3e3b', numberColor: '#0e2238' },
    awayKit: { primary: '#142654', secondary: '#75aadb', shorts: '#142654', socks: '#142654', gkPrimary: '#e6a825', gkSecondary: '#11161d', numberColor: '#ffffff' },
    stars: { 9: { name: 'L. Montiel', ovr: 92 }, 10: { name: 'J. Alvarez', ovr: 89 }, 6: { name: 'E. Fernandez', ovr: 88 } },
    tactics: { attackingStyle: 'possession', lineHeight: 62, pressing: 68 },
  },
  {
    id: 'fra', name: 'France', shortName: 'FRA', category: 'national', region: 'UEFA', ovr: 89, budget: 200, formation: '4-2-3-1',
    homeKit: { primary: '#163570', secondary: '#d9b35f', shorts: '#f4f6f9', socks: '#c92a35', gkPrimary: '#36c96c', gkSecondary: '#103b21', numberColor: '#d9b35f' },
    awayKit: { primary: '#f4f6f9', secondary: '#163570', shorts: '#163570', socks: '#f4f6f9', gkPrimary: '#e39324', gkSecondary: '#1c1c1c', numberColor: '#163570' },
    stars: { 10: { name: 'K. Moreau', ovr: 92 }, 8: { name: 'A. Griezmann', ovr: 88 }, 5: { name: 'A. Tchouameni', ovr: 87 } },
    tactics: { attackingStyle: 'counter', lineHeight: 58, pressing: 64 },
  },
  {
    id: 'esp', name: 'Spain', shortName: 'ESP', category: 'national', region: 'UEFA', ovr: 88, budget: 185, formation: '4-3-3',
    homeKit: { primary: '#c81d25', secondary: '#f0b429', shorts: '#102542', socks: '#c81d25', gkPrimary: '#39a0ed', gkSecondary: '#132d46', numberColor: '#f0b429' },
    awayKit: { primary: '#f2e8cf', secondary: '#c81d25', shorts: '#1e3a5f', socks: '#f2e8cf', gkPrimary: '#1d2d44', gkSecondary: '#39a0ed', numberColor: '#c81d25' },
    stars: { 5: { name: 'R. Navarro', ovr: 91 }, 8: { name: 'L. Williams', ovr: 88 }, 6: { name: 'P. Pedri', ovr: 88 } },
    tactics: { attackingStyle: 'possession', defensiveStyle: 'high-press', lineHeight: 72, pressing: 78 },
  },
  {
    id: 'bra', name: 'Brazil', shortName: 'BRA', category: 'national', region: 'CONMEBOL', ovr: 87, budget: 175, formation: '4-3-3',
    homeKit: { primary: '#f5c71a', secondary: '#147d3f', shorts: '#1b4f9c', socks: '#f5f5f5', gkPrimary: '#1c2541', gkSecondary: '#6fffe9', numberColor: '#147d3f' },
    awayKit: { primary: '#1b4f9c', secondary: '#f5c71a', shorts: '#f5f5f5', socks: '#1b4f9c', gkPrimary: '#43aa8b', gkSecondary: '#1b263b', numberColor: '#f5c71a' },
    stars: { 8: { name: 'V. Junior', ovr: 91 }, 10: { name: 'R. Rodrygo', ovr: 88 }, 0: { name: 'A. Alisson', ovr: 89 } },
    tactics: { attackingStyle: 'wing-play', lineHeight: 64, width: 74 },
  },
  {
    id: 'eng', name: 'England', shortName: 'ENG', category: 'national', region: 'UEFA', ovr: 87, budget: 195, formation: '4-2-3-1',
    homeKit: { primary: '#f5f7fa', secondary: '#1b2d5b', shorts: '#1b2d5b', socks: '#f5f7fa', gkPrimary: '#118ab2', gkSecondary: '#073b4c', numberColor: '#1b2d5b' },
    awayKit: { primary: '#9e1c30', secondary: '#f5f7fa', shorts: '#11161d', socks: '#9e1c30', gkPrimary: '#f4d35e', gkSecondary: '#11161d', numberColor: '#f5f7fa' },
    stars: { 10: { name: 'H. Kane', ovr: 90 }, 8: { name: 'J. Bellingham', ovr: 91 }, 9: { name: 'B. Saka', ovr: 88 } },
  },
  {
    id: 'ger', name: 'Germany', shortName: 'GER', category: 'national', region: 'UEFA', ovr: 86, budget: 170, formation: '4-2-3-1',
    homeKit: { primary: '#f4f4f4', secondary: '#191919', shorts: '#191919', socks: '#f4f4f4', gkPrimary: '#2a9d8f', gkSecondary: '#264653', numberColor: '#191919' },
    awayKit: { primary: '#1e2736', secondary: '#d9b35f', shorts: '#1e2736', socks: '#1e2736', gkPrimary: '#e76f51', gkSecondary: '#111111', numberColor: '#f4f4f4' },
    stars: { 8: { name: 'J. Musiala', ovr: 89 }, 7: { name: 'F. Wirtz', ovr: 89 } },
    tactics: { defensiveStyle: 'high-press', lineHeight: 68, pressing: 74 },
  },
  {
    id: 'por', name: 'Portugal', shortName: 'POR', category: 'national', region: 'UEFA', ovr: 86, budget: 160, formation: '4-3-3',
    homeKit: { primary: '#a61c28', secondary: '#1e6b43', shorts: '#1e6b43', socks: '#a61c28', gkPrimary: '#212529', gkSecondary: '#d9b35f', numberColor: '#f4e04d' },
    awayKit: { primary: '#e9ecef', secondary: '#2b59c3', shorts: '#2b59c3', socks: '#e9ecef', gkPrimary: '#1b998b', gkSecondary: '#1a1a1a', numberColor: '#2b59c3' },
    stars: { 7: { name: 'B. Fernandes', ovr: 88 }, 2: { name: 'R. Dias', ovr: 88 }, 8: { name: 'R. Leao', ovr: 87 } },
  },
  {
    id: 'ned', name: 'Netherlands', shortName: 'NED', category: 'national', region: 'UEFA', ovr: 85, budget: 150, formation: '4-3-3',
    homeKit: { primary: '#ef6c1b', secondary: '#171717', shorts: '#ef6c1b', socks: '#ef6c1b', gkPrimary: '#2ec4b6', gkSecondary: '#011627', numberColor: '#171717' },
    awayKit: { primary: '#162848', secondary: '#ef6c1b', shorts: '#162848', socks: '#162848', gkPrimary: '#ffbf69', gkSecondary: '#162848', numberColor: '#ffffff' },
    stars: { 2: { name: 'V. Van Dijk', ovr: 89 }, 6: { name: 'F. De Jong', ovr: 87 } },
  },
  {
    id: 'ita', name: 'Italy', shortName: 'ITA', category: 'national', region: 'UEFA', ovr: 84, budget: 145, formation: '3-5-2',
    homeKit: { primary: '#1554b0', secondary: '#ffffff', shorts: '#ffffff', socks: '#1554b0', gkPrimary: '#38b000', gkSecondary: '#132a13', numberColor: '#ffffff' },
    awayKit: { primary: '#f8f9fa', secondary: '#1554b0', shorts: '#1554b0', socks: '#f8f9fa', gkPrimary: '#f4a261', gkSecondary: '#1a1a1a', numberColor: '#1554b0' },
    stars: { 0: { name: 'G. Donnarumma', ovr: 88 }, 6: { name: 'N. Barella', ovr: 87 } },
    tactics: { defensiveStyle: 'low-block', lineHeight: 45 },
  },
  {
    id: 'bel', name: 'Belgium', shortName: 'BEL', category: 'national', region: 'UEFA', ovr: 83, budget: 130, formation: '4-2-3-1',
    homeKit: { primary: '#8c1d2c', secondary: '#d9b35f', shorts: '#1a1a1a', socks: '#8c1d2c', gkPrimary: '#4cc9f0', gkSecondary: '#0c1821', numberColor: '#d9b35f' },
    awayKit: { primary: '#63b4d1', secondary: '#f4f4f4', shorts: '#4a3228', socks: '#f4f4f4', gkPrimary: '#1d3557', gkSecondary: '#f1faee', numberColor: '#ffffff' },
    stars: { 8: { name: 'K. De Bruyne', ovr: 90 } },
  },
  {
    id: 'cro', name: 'Croatia', shortName: 'CRO', category: 'national', region: 'UEFA', ovr: 82, budget: 110, formation: '4-3-3',
    homeKit: { primary: '#d92632', secondary: '#f7f7f7', shorts: '#f7f7f7', socks: '#1a428a', gkPrimary: '#1c1f24', gkSecondary: '#84cc16', numberColor: '#1a428a' },
    awayKit: { primary: '#13316c', secondary: '#d92632', shorts: '#13316c', socks: '#13316c', gkPrimary: '#f59e0b', gkSecondary: '#111111', numberColor: '#f7f7f7' },
    stars: { 6: { name: 'L. Modric', ovr: 86 }, 2: { name: 'J. Gvardiol', ovr: 85 } },
  },
  {
    id: 'uru', name: 'Uruguay', shortName: 'URU', category: 'national', region: 'CONMEBOL', ovr: 83, budget: 115, formation: '4-3-3',
    homeKit: { primary: '#5cb3e8', secondary: '#14191f', shorts: '#14191f', socks: '#14191f', gkPrimary: '#e63946', gkSecondary: '#1d3557', numberColor: '#14191f' },
    awayKit: { primary: '#f4f5f7', secondary: '#5cb3e8', shorts: '#f4f5f7', socks: '#5cb3e8', gkPrimary: '#2a9d8f', gkSecondary: '#111111', numberColor: '#14191f' },
    stars: { 7: { name: 'F. Valverde', ovr: 89 } },
  },
  {
    id: 'col', name: 'Colombia', shortName: 'COL', category: 'national', region: 'CONMEBOL', ovr: 82, budget: 105, formation: '4-2-3-1',
    homeKit: { primary: '#f5c400', secondary: '#d1262e', shorts: '#193570', socks: '#d1262e', gkPrimary: '#16697a', gkSecondary: '#ede7e3', numberColor: '#193570' },
    awayKit: { primary: '#1e1f24', secondary: '#f0713b', shorts: '#1e1f24', socks: '#1e1f24', gkPrimary: '#8ac926', gkSecondary: '#191919', numberColor: '#f0713b' },
    stars: { 7: { name: 'L. Diaz', ovr: 86 } },
  },
  {
    id: 'usa', name: 'United States', shortName: 'USA', category: 'national', region: 'CONCACAF', ovr: 80, budget: 120, formation: '4-3-3',
    homeKit: { primary: '#f4f6f9', secondary: '#1d3557', shorts: '#1d3557', socks: '#f4f6f9', gkPrimary: '#2ec4b6', gkSecondary: '#011627', numberColor: '#b5172e' },
    awayKit: { primary: '#1d3557', secondary: '#c82333', shorts: '#1d3557', socks: '#c82333', gkPrimary: '#f4a261', gkSecondary: '#111111', numberColor: '#ffffff' },
    stars: { 8: { name: 'C. Pulisic', ovr: 84 } },
  },
  {
    id: 'mex', name: 'Mexico', shortName: 'MEX', category: 'national', region: 'CONCACAF', ovr: 79, budget: 105, formation: '4-3-3',
    homeKit: { primary: '#10663d', secondary: '#d4af37', shorts: '#f4f6f9', socks: '#b8212b', gkPrimary: '#f77f00', gkSecondary: '#111111', numberColor: '#ffffff' },
    awayKit: { primary: '#e9ecef', secondary: '#10663d', shorts: '#10663d', socks: '#e9ecef', gkPrimary: '#1d3557', gkSecondary: '#a8dadc', numberColor: '#10663d' },
  },
  {
    id: 'can', name: 'Canada', shortName: 'CAN', category: 'national', region: 'CONCACAF', ovr: 78, budget: 90, formation: '4-4-2',
    homeKit: { primary: '#c8102e', secondary: '#ffffff', shorts: '#c8102e', socks: '#c8102e', gkPrimary: '#1c2541', gkSecondary: '#5bc0be', numberColor: '#ffffff' },
    awayKit: { primary: '#f4f4f4', secondary: '#c8102e', shorts: '#f4f4f4', socks: '#c8102e', gkPrimary: '#38b000', gkSecondary: '#111111', numberColor: '#c8102e' },
    stars: { 1: { name: 'A. Davies', ovr: 84 }, 9: { name: 'J. David', ovr: 83 } },
  },
  {
    id: 'jpn', name: 'Japan', shortName: 'JPN', category: 'national', region: 'AFC', ovr: 81, budget: 100, formation: '4-2-3-1',
    homeKit: { primary: '#142a66', secondary: '#e63946', shorts: '#142a66', socks: '#142a66', gkPrimary: '#80ed99', gkSecondary: '#22577a', numberColor: '#ffffff' },
    awayKit: { primary: '#f5f6f8', secondary: '#142a66', shorts: '#142a66', socks: '#f5f6f8', gkPrimary: '#f72585', gkSecondary: '#111111', numberColor: '#142a66' },
    stars: { 9: { name: 'T. Kubo', ovr: 84 }, 7: { name: 'K. Mitoma', ovr: 83 } },
    tactics: { attackingStyle: 'possession', pressing: 76 },
  },
  {
    id: 'kor', name: 'South Korea', shortName: 'KOR', category: 'national', region: 'AFC', ovr: 79, budget: 95, formation: '4-4-2',
    homeKit: { primary: '#cd2e3a', secondary: '#0047a0', shorts: '#1c1f24', socks: '#cd2e3a', gkPrimary: '#38b000', gkSecondary: '#111111', numberColor: '#ffffff' },
    awayKit: { primary: '#1a1d24', secondary: '#cd2e3a', shorts: '#1a1d24', socks: '#1a1d24', gkPrimary: '#f4a261', gkSecondary: '#1a1d24', numberColor: '#ffffff' },
    stars: { 9: { name: 'H. Son', ovr: 87 } },
  },
  {
    id: 'mar', name: 'Morocco', shortName: 'MAR', category: 'national', region: 'CAF', ovr: 82, budget: 100, formation: '4-3-3',
    homeKit: { primary: '#a81c2b', secondary: '#17663a', shorts: '#17663a', socks: '#a81c2b', gkPrimary: '#2b2d42', gkSecondary: '#edf2f4', numberColor: '#17663a' },
    awayKit: { primary: '#f5f5f5', secondary: '#a81c2b', shorts: '#f5f5f5', socks: '#17663a', gkPrimary: '#e09f3e', gkSecondary: '#111111', numberColor: '#a81c2b' },
    stars: { 4: { name: 'A. Hakimi', ovr: 86 } },
  },
  {
    id: 'sen', name: 'Senegal', shortName: 'SEN', category: 'national', region: 'CAF', ovr: 80, budget: 85, formation: '4-3-3',
    homeKit: { primary: '#f5f6f7', secondary: '#167a44', shorts: '#f5f6f7', socks: '#167a44', gkPrimary: '#1d3557', gkSecondary: '#f1faee', numberColor: '#167a44' },
    awayKit: { primary: '#167a44', secondary: '#f4d35e', shorts: '#167a44', socks: '#167a44', gkPrimary: '#e63946', gkSecondary: '#111111', numberColor: '#f4d35e' },
    stars: { 8: { name: 'S. Mane', ovr: 84 } },
  },
  {
    id: 'nga', name: 'Nigeria', shortName: 'NGA', category: 'national', region: 'CAF', ovr: 80, budget: 88, formation: '4-4-2',
    homeKit: { primary: '#0f7a44', secondary: '#e8f5e9', shorts: '#0f7a44', socks: '#0f7a44', gkPrimary: '#1d1e22', gkSecondary: '#f4d35e', numberColor: '#ffffff' },
    awayKit: { primary: '#161b18', secondary: '#24c271', shorts: '#161b18', socks: '#161b18', gkPrimary: '#ef476f', gkSecondary: '#111111', numberColor: '#24c271' },
    stars: { 9: { name: 'V. Osimhen', ovr: 87 } },
  },
  {
    id: 'aus', name: 'Australia', shortName: 'AUS', category: 'national', region: 'AFC', ovr: 76, budget: 75, formation: '4-4-2',
    homeKit: { primary: '#f2b705', secondary: '#0d6b3d', shorts: '#0d6b3d', socks: '#f2b705', gkPrimary: '#1e3a5f', gkSecondary: '#ffffff', numberColor: '#0d6b3d' },
    awayKit: { primary: '#1b3022', secondary: '#f2b705', shorts: '#1b3022', socks: '#1b3022', gkPrimary: '#3a86ff', gkSecondary: '#111111', numberColor: '#f2b705' },
  },
  {
    id: 'sui', name: 'Switzerland', shortName: 'SUI', category: 'national', region: 'UEFA', ovr: 81, budget: 95, formation: '3-5-2',
    homeKit: { primary: '#d52b1e', secondary: '#ffffff', shorts: '#ffffff', socks: '#d52b1e', gkPrimary: '#1b263b', gkSecondary: '#778da9', numberColor: '#ffffff' },
    awayKit: { primary: '#f4f4f4', secondary: '#d52b1e', shorts: '#d52b1e', socks: '#f4f4f4', gkPrimary: '#2a9d8f', gkSecondary: '#111111', numberColor: '#d52b1e' },
  },
  {
    id: 'den', name: 'Denmark', shortName: 'DEN', category: 'national', region: 'UEFA', ovr: 80, budget: 92, formation: '4-3-3',
    homeKit: { primary: '#c8102e', secondary: '#f4f4f4', shorts: '#f4f4f4', socks: '#c8102e', gkPrimary: '#2b2d42', gkSecondary: '#edf2f4', numberColor: '#ffffff' },
    awayKit: { primary: '#f4f4f4', secondary: '#c8102e', shorts: '#c8102e', socks: '#f4f4f4', gkPrimary: '#457b9d', gkSecondary: '#111111', numberColor: '#c8102e' },
  },
  {
    id: 'ecu', name: 'Ecuador', shortName: 'ECU', category: 'national', region: 'CONMEBOL', ovr: 79, budget: 80, formation: '4-2-3-1',
    homeKit: { primary: '#ffdd00', secondary: '#034ea2', shorts: '#034ea2', socks: '#ed1c24', gkPrimary: '#1c1f24', gkSecondary: '#00b4d8', numberColor: '#034ea2' },
    awayKit: { primary: '#034ea2', secondary: '#ffdd00', shorts: '#034ea2', socks: '#034ea2', gkPrimary: '#e07a5f', gkSecondary: '#111111', numberColor: '#ffdd00' },
  },
  {
    id: 'aut', name: 'Austria', shortName: 'AUT', category: 'national', region: 'UEFA', ovr: 79, budget: 85, formation: '4-2-3-1',
    homeKit: { primary: '#b51e2a', secondary: '#ffffff', shorts: '#b51e2a', socks: '#b51e2a', gkPrimary: '#1b4332', gkSecondary: '#95d5b2', numberColor: '#ffffff' },
    awayKit: { primary: '#f2f4f7', secondary: '#22c55e', shorts: '#1f2937', socks: '#f2f4f7', gkPrimary: '#f4a261', gkSecondary: '#111111', numberColor: '#1f2937' },
  },
  {
    id: 'pol', name: 'Poland', shortName: 'POL', category: 'national', region: 'UEFA', ovr: 78, budget: 80, formation: '5-3-2',
    homeKit: { primary: '#f4f4f4', secondary: '#dc143c', shorts: '#dc143c', socks: '#f4f4f4', gkPrimary: '#264653', gkSecondary: '#2a9d8f', numberColor: '#dc143c' },
    awayKit: { primary: '#dc143c', secondary: '#f4f4f4', shorts: '#f4f4f4', socks: '#dc143c', gkPrimary: '#f4d35e', gkSecondary: '#111111', numberColor: '#ffffff' },
  },
  {
    id: 'srb', name: 'Serbia', shortName: 'SRB', category: 'national', region: 'UEFA', ovr: 78, budget: 80, formation: '3-5-2',
    homeKit: { primary: '#a61c28', secondary: '#1c3e75', shorts: '#a61c28', socks: '#a61c28', gkPrimary: '#16697a', gkSecondary: '#ffffff', numberColor: '#ffffff' },
    awayKit: { primary: '#f5f5f5', secondary: '#1c3e75', shorts: '#1c3e75', socks: '#f5f5f5', gkPrimary: '#38b000', gkSecondary: '#111111', numberColor: '#1c3e75' },
  },
  {
    id: 'ukr', name: 'Ukraine', shortName: 'UKR', category: 'national', region: 'UEFA', ovr: 78, budget: 78, formation: '4-1-2-1-2',
    homeKit: { primary: '#ffd500', secondary: '#005bbb', shorts: '#ffd500', socks: '#ffd500', gkPrimary: '#2b2d42', gkSecondary: '#edf2f4', numberColor: '#005bbb' },
    awayKit: { primary: '#005bbb', secondary: '#ffd500', shorts: '#005bbb', socks: '#005bbb', gkPrimary: '#2a9d8f', gkSecondary: '#111111', numberColor: '#ffd500' },
  },
  {
    id: 'nor', name: 'Norway', shortName: 'NOR', category: 'national', region: 'UEFA', ovr: 80, budget: 90, formation: '4-3-3',
    homeKit: { primary: '#ba0c2f', secondary: '#00205b', shorts: '#00205b', socks: '#ba0c2f', gkPrimary: '#1b4332', gkSecondary: '#d8f3dc', numberColor: '#ffffff' },
    awayKit: { primary: '#f4f6f8', secondary: '#00205b', shorts: '#00205b', socks: '#f4f6f8', gkPrimary: '#e07a5f', gkSecondary: '#111111', numberColor: '#00205b' },
  },
  {
    id: 'egy', name: 'Egypt', shortName: 'EGY', category: 'national', region: 'CAF', ovr: 77, budget: 72, formation: '4-3-3',
    homeKit: { primary: '#ce1126', secondary: '#1c1c1c', shorts: '#f4f4f4', socks: '#1c1c1c', gkPrimary: '#38b000', gkSecondary: '#111111', numberColor: '#ffffff' },
    awayKit: { primary: '#f4f4f4', secondary: '#ce1126', shorts: '#1c1c1c', socks: '#f4f4f4', gkPrimary: '#3a86ff', gkSecondary: '#111111', numberColor: '#1c1c1c' },
  },
  {
    id: 'gha', name: 'Ghana', shortName: 'GHA', category: 'national', region: 'CAF', ovr: 76, budget: 68, formation: '4-2-3-1',
    homeKit: { primary: '#f5f6f7', secondary: '#1b1d20', shorts: '#f5f6f7', socks: '#f5f6f7', gkPrimary: '#d97706', gkSecondary: '#111111', numberColor: '#1b1d20' },
    awayKit: { primary: '#b91c1c', secondary: '#facc15', shorts: '#166534', socks: '#b91c1c', gkPrimary: '#0ea5e9', gkSecondary: '#111111', numberColor: '#facc15' },
  },

  // === 12 ELITE CLUB TEAMS (Career Mode / Kick Off) ===
  {
    id: 'mad', name: 'Real Madrid CF', shortName: 'RMA', category: 'club', region: 'La Liga', ovr: 90, budget: 240, formation: '4-3-3',
    homeKit: { primary: '#f7f8fa', secondary: '#d9b35f', shorts: '#f7f8fa', socks: '#f7f8fa', gkPrimary: '#1e6091', gkSecondary: '#111111', numberColor: '#1c2541' },
    awayKit: { primary: '#f26a21', secondary: '#1c1f24', shorts: '#1c1f24', socks: '#f26a21', gkPrimary: '#2ec4b6', gkSecondary: '#111111', numberColor: '#1c1f24' },
  },
  {
    id: 'mci', name: 'Manchester City', shortName: 'MCI', category: 'club', region: 'Premier League', ovr: 89, budget: 260, formation: '4-2-3-1',
    homeKit: { primary: '#6cabdd', secondary: '#1c2c5b', shorts: '#f4f6f8', socks: '#6cabdd', gkPrimary: '#ff6b6b', gkSecondary: '#111111', numberColor: '#1c2c5b' },
    awayKit: { primary: '#1e2b38', secondary: '#e9c46a', shorts: '#1e2b38', socks: '#1e2b38', gkPrimary: '#2ec4b6', gkSecondary: '#111111', numberColor: '#e9c46a' },
  },
  {
    id: 'fcb', name: 'FC Barcelona', shortName: 'FCB', category: 'club', region: 'La Liga', ovr: 88, budget: 190, formation: '4-3-3',
    homeKit: { primary: '#1a3668', secondary: '#a50044', shorts: '#1a3668', socks: '#a50044', gkPrimary: '#2ec4b6', gkSecondary: '#0d1b2a', numberColor: '#f5c400' },
    awayKit: { primary: '#1a1c20', secondary: '#a50044', shorts: '#1a1c20', socks: '#1a1c20', gkPrimary: '#90be6d', gkSecondary: '#111111', numberColor: '#f4f4f4' },
  },
  {
    id: 'bay', name: 'Bayern Munich', shortName: 'BAY', category: 'club', region: 'Bundesliga', ovr: 88, budget: 210, formation: '4-2-3-1',
    homeKit: { primary: '#b81326', secondary: '#111111', shorts: '#b81326', socks: '#b81326', gkPrimary: '#4cc9f0', gkSecondary: '#111111', numberColor: '#ffffff' },
    awayKit: { primary: '#1a1d24', secondary: '#38bdf8', shorts: '#1a1d24', socks: '#1a1d24', gkPrimary: '#f4a261', gkSecondary: '#111111', numberColor: '#ffffff' },
  },
  {
    id: 'liv', name: 'Liverpool FC', shortName: 'LIV', category: 'club', region: 'Premier League', ovr: 87, budget: 195, formation: '4-3-3',
    homeKit: { primary: '#b51722', secondary: '#f0b429', shorts: '#b51722', socks: '#b51722', gkPrimary: '#222222', gkSecondary: '#2ec4b6', numberColor: '#f0b429' },
    awayKit: { primary: '#1d2d35', secondary: '#5eead4', shorts: '#1d2d35', socks: '#1d2d35', gkPrimary: '#f59e0b', gkSecondary: '#111111', numberColor: '#f4f4f4' },
  },
  {
    id: 'ars', name: 'Arsenal FC', shortName: 'ARS', category: 'club', region: 'Premier League', ovr: 87, budget: 190, formation: '4-3-3',
    homeKit: { primary: '#db0007', secondary: '#f5f5f5', shorts: '#f5f5f5', socks: '#db0007', gkPrimary: '#063672', gkSecondary: '#ffffff', numberColor: '#f5f5f5' },
    awayKit: { primary: '#1a1f24', secondary: '#2ec4b6', shorts: '#1a1f24', socks: '#1a1f24', gkPrimary: '#ffd166', gkSecondary: '#111111', numberColor: '#ffffff' },
  },
  {
    id: 'psg', name: 'Paris Saint-Germain', shortName: 'PSG', category: 'club', region: 'Ligue 1', ovr: 86, budget: 230, formation: '4-3-3',
    homeKit: { primary: '#0f2342', secondary: '#da291c', shorts: '#0f2342', socks: '#0f2342', gkPrimary: '#38b000', gkSecondary: '#111111', numberColor: '#ffffff' },
    awayKit: { primary: '#f4f6f9', secondary: '#0f2342', shorts: '#f4f6f9', socks: '#f4f6f9', gkPrimary: '#e76f51', gkSecondary: '#111111', numberColor: '#0f2342' },
  },
  {
    id: 'int', name: 'Inter Milan', shortName: 'INT', category: 'club', region: 'Serie A', ovr: 86, budget: 160, formation: '3-5-2',
    homeKit: { primary: '#010e80', secondary: '#111111', shorts: '#111111', socks: '#111111', gkPrimary: '#f4a261', gkSecondary: '#111111', numberColor: '#d9b35f' },
    awayKit: { primary: '#f4f6f8', secondary: '#010e80', shorts: '#f4f6f8', socks: '#f4f6f8', gkPrimary: '#2a9d8f', gkSecondary: '#111111', numberColor: '#010e80' },
  },
  {
    id: 'acm', name: 'AC Milan', shortName: 'ACM', category: 'club', region: 'Serie A', ovr: 84, budget: 145, formation: '4-2-3-1',
    homeKit: { primary: '#9e1923', secondary: '#141414', shorts: '#f4f4f4', socks: '#141414', gkPrimary: '#2ec4b6', gkSecondary: '#111111', numberColor: '#ffffff' },
    awayKit: { primary: '#f5f6f7', secondary: '#9e1923', shorts: '#f5f6f7', socks: '#f5f6f7', gkPrimary: '#1d3557', gkSecondary: '#ffffff', numberColor: '#9e1923' },
  },
  {
    id: 'bvb', name: 'Borussia Dortmund', shortName: 'BVB', category: 'club', region: 'Bundesliga', ovr: 84, budget: 155, formation: '4-2-3-1',
    homeKit: { primary: '#fde100', secondary: '#111111', shorts: '#111111', socks: '#fde100', gkPrimary: '#0077b6', gkSecondary: '#111111', numberColor: '#111111' },
    awayKit: { primary: '#181818', secondary: '#fde100', shorts: '#181818', socks: '#181818', gkPrimary: '#e63946', gkSecondary: '#111111', numberColor: '#fde100' },
  },
  {
    id: 'mia', name: 'Inter Miami CF', shortName: 'MIA', category: 'club', region: 'MLS', ovr: 79, budget: 120, formation: '4-3-3',
    homeKit: { primary: '#e8a2b8', secondary: '#1c1c1e', shorts: '#e8a2b8', socks: '#e8a2b8', gkPrimary: '#14213d', gkSecondary: '#ffffff', numberColor: '#1c1c1e' },
    awayKit: { primary: '#1c1c1e', secondary: '#e8a2b8', shorts: '#1c1c1e', socks: '#1c1c1e', gkPrimary: '#2a9d8f', gkSecondary: '#111111', numberColor: '#e8a2b8' },
  },
  {
    id: 'juv', name: 'Juventus FC', shortName: 'JUV', category: 'club', region: 'Serie A', ovr: 84, budget: 150, formation: '4-1-2-1-2',
    homeKit: { primary: '#e9ecef', secondary: '#111317', shorts: '#111317', socks: '#e9ecef', gkPrimary: '#1d7874', gkSecondary: '#111111', numberColor: '#111317' },
    awayKit: { primary: '#183642', secondary: '#e0c078', shorts: '#183642', socks: '#183642', gkPrimary: '#e07a5f', gkSecondary: '#111111', numberColor: '#e0c078' },
  },
];

function generatePlayer(
  teamId: string,
  teamName: string,
  teamOvr: number,
  idx: number,
  pos: Position,
  subPos: SubPosition,
  shirt: number,
  name: string,
  ovr: number,
  rand: () => number,
): PlayerData {
  const age = pos === 'GK' ? 23 + Math.floor(rand() * 12) : 19 + Math.floor(rand() * 14);
  const potential = clamp(ovr + (age < 24 ? 4 + rand() * 6 : age < 28 ? 1 + rand() * 3 : 0), ovr, 96);
  const variance = () => (rand() - 0.5) * 10;

  let pace = 70, shooting = 60, passing = 68, dribbling = 68, defending = 55, physical = 70;
  let gkReflex: number | undefined;
  let gkDiving: number | undefined;
  let gkHandling: number | undefined;

  if (pos === 'GK') {
    pace = clamp(ovr - 28 + variance(), 38, 65);
    shooting = clamp(32 + variance(), 22, 50);
    passing = clamp(ovr - 12 + variance(), 52, 86);
    dribbling = clamp(ovr - 20 + variance(), 40, 72);
    defending = clamp(ovr - 26 + variance(), 35, 65);
    physical = clamp(ovr - 4 + variance(), 60, 90);
    gkReflex = clamp(ovr + 2 + variance() * 0.5, 58, 96);
    gkDiving = clamp(ovr + 1 + variance() * 0.5, 58, 95);
    gkHandling = clamp(ovr + variance() * 0.5, 56, 94);
  } else if (pos === 'DEF') {
    pace = clamp(ovr - (subPos === 'CB' ? 8 : 1) + variance(), 56, 93);
    shooting = clamp(ovr - 26 + variance(), 38, 72);
    passing = clamp(ovr - 8 + variance(), 58, 88);
    dribbling = clamp(ovr - 12 + variance(), 52, 86);
    defending = clamp(ovr + 3 + variance() * 0.6, 62, 95);
    physical = clamp(ovr + 2 + variance() * 0.7, 64, 94);
  } else if (pos === 'MID') {
    pace = clamp(ovr - 5 + variance(), 60, 92);
    shooting = clamp(ovr - 8 + variance(), 55, 89);
    passing = clamp(ovr + 3 + variance() * 0.6, 64, 95);
    dribbling = clamp(ovr + 1 + variance() * 0.6, 62, 94);
    defending = clamp(ovr - (subPos === 'CDM' ? 0 : 14) + variance(), 48, 90);
    physical = clamp(ovr - 6 + variance(), 58, 88);
  } else {
    pace = clamp(ovr + (subPos === 'ST' ? -1 : 4) + variance(), 66, 97);
    shooting = clamp(ovr + 3 + variance() * 0.6, 64, 96);
    passing = clamp(ovr - 8 + variance(), 58, 90);
    dribbling = clamp(ovr + 2 + variance() * 0.6, 66, 96);
    defending = clamp(ovr - 38 + variance(), 28, 60);
    physical = clamp(ovr - 6 + variance(), 58, 91);
  }

  const valueMult = Math.pow(Math.max(0.5, (ovr - 58) / 25), 2.8);
  const ageFactor = age <= 24 ? 1.25 : age <= 28 ? 1.05 : age <= 31 ? 0.8 : 0.55;
  const value = Math.max(2, Math.round(valueMult * 18 * ageFactor * 10) / 10);
  const wage = Math.max(15, Math.round(value * 2.6 + (teamOvr - 70) * 2));

  return {
    id: `${teamId}_p${idx + 1}`,
    name,
    shirtNumber: shirt,
    position: pos,
    subPosition: subPos,
    age,
    nationality: teamName,
    ovr,
    potential,
    value,
    wage,
    preferredFoot: rand() < 0.25 ? 'L' : 'R',
    weakFoot: clamp(2 + Math.floor(rand() * 4), 2, 5),
    skillMoves: pos === 'GK' ? 1 : clamp((pos === 'FWD' ? 3 : 2) + Math.floor(rand() * 3), 2, 5),
    attributes: { pace, shooting, passing, dribbling, defending, physical, gkReflex, gkDiving, gkHandling },
    fitness: 95 + Math.floor(rand() * 6),
    morale: 78 + Math.floor(rand() * 18),
  };
}

function buildTeam(spec: RawTeamSpec): TeamData {
  const rand = seededRand(hashStr(spec.id));
  const squadNames = generateSquadNames(spec, 18);
  const slots = FORMATIONS[spec.formation].slots;

  const benchPlan: Array<{ pos: Position; subPos: SubPosition; shirt: number }> = [
    { pos: 'GK', subPos: 'GK', shirt: 13 },
    { pos: 'DEF', subPos: 'CB', shirt: 15 },
    { pos: 'DEF', subPos: 'LB', shirt: 12 },
    { pos: 'MID', subPos: 'CDM', shirt: 14 },
    { pos: 'MID', subPos: 'CM', shirt: 16 },
    { pos: 'FWD', subPos: 'LW', shirt: 17 },
    { pos: 'FWD', subPos: 'ST', shirt: 18 },
  ];

  const usedNumbers = new Set<number>();
  const startingShirts = [1, 2, 4, 5, 3, 6, 8, 10, 7, 9, 11];
  const players: PlayerData[] = [];

  for (let i = 0; i < 11; i++) {
    const slot = slots[i];
    const star = spec.stars?.[i];
    const name = squadNames[i];
    const shirt = startingShirts[i];
    usedNumbers.add(shirt);
    const ovr = star ? star.ovr : clamp(spec.ovr + (rand() - 0.45) * 6, 65, 93);
    players.push(generatePlayer(spec.id, spec.name, spec.ovr, i, slot.position, slot.subPosition, shirt, name, ovr, rand));
  }

  for (let b = 0; b < 7; b++) {
    const bp = benchPlan[b];
    const idx = 11 + b;
    let shirt = bp.shirt;
    while (usedNumbers.has(shirt)) shirt++;
    usedNumbers.add(shirt);
    const name = squadNames[idx];
    const ovr = clamp(spec.ovr - 4 + (rand() - 0.5) * 5, 62, 88);
    players.push(generatePlayer(spec.id, spec.name, spec.ovr, idx, bp.pos, bp.subPos, shirt, name, ovr, rand));
  }

  const starters = players.slice(0, 11);
  const avg = (items: PlayerData[]) =>
    Math.round(items.reduce((acc, p) => acc + p.ovr, 0) / Math.max(1, items.length));

  const attack = avg(starters.filter((p) => p.position === 'FWD'));
  const midfield = avg(starters.filter((p) => p.position === 'MID'));
  const defense = avg(starters.filter((p) => p.position === 'DEF' || p.position === 'GK'));

  const tactics: TeamTactics = {
    formation: spec.formation,
    defensiveStyle: spec.tactics?.defensiveStyle || 'balanced',
    attackingStyle: spec.tactics?.attackingStyle || 'balanced',
    pressing: spec.tactics?.pressing ?? 58,
    lineHeight: spec.tactics?.lineHeight ?? 55,
    width: spec.tactics?.width ?? 60,
  };

  return {
    id: spec.id,
    name: spec.name,
    shortName: spec.shortName,
    category: spec.category,
    region: spec.region,
    ovr: avg(starters),
    attack,
    midfield,
    defense,
    budget: spec.budget,
    homeKit: spec.homeKit,
    awayKit: spec.awayKit,
    defaultFormation: spec.formation,
    defaultTactics: tactics,
    players,
    startingIds: players.slice(0, 11).map((p) => p.id),
    benchIds: players.slice(11, 18).map((p) => p.id),
    captainId: players[6].id,
    penaltyTakerId: players[9].id,
    freeKickTakerId: players[7].id,
    cornerTakerId: players[8].id,
  };
}

export const TEAMS: TeamData[] = RAW_TEAMS.map(buildTeam);

export const NATIONAL_TEAMS: TeamData[] = TEAMS.filter((t) => t.category === 'national');
export const CLUB_TEAMS: TeamData[] = TEAMS.filter((t) => t.category === 'club');

export function getTeamById(id: string): TeamData {
  return TEAMS.find((t) => t.id === id) || TEAMS[0];
}

export function cloneTeam(team: TeamData): TeamData {
  return JSON.parse(JSON.stringify(team));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function colorDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

export function areKitsClashing(a: KitColors, b: KitColors, colorblindSafe = false): boolean {
  const threshold = colorblindSafe ? 165 : 115;
  return colorDistance(a.primary, b.primary) < threshold;
}

const GK_OUTFIELD_MIN = 95;
const GK_GK_MIN = 60;
const GK_PALETTE = ['#22c55e', '#f59e0b', '#ec4899', '#06b6d4', '#a855f7', '#111111', '#f4f4f4', '#ef4444'];

export function resolveMatchKits(
  homeTeam: TeamData,
  awayTeam: TeamData,
  colorblindSafe = false,
): { homeKit: KitColors; awayKit: KitColors } {
  const homeKit = { ...homeTeam.homeKit };
  let awayKit = { ...awayTeam.homeKit };

  if (areKitsClashing(homeKit, awayKit, colorblindSafe)) {
    awayKit = { ...awayTeam.awayKit };
  }
  if (areKitsClashing(homeKit, awayKit, colorblindSafe)) {
    // High-contrast fallback kit
    const homeLum = hexToRgb(homeKit.primary).reduce((s, v) => s + v, 0) / 3;
    awayKit = homeLum > 140
      ? { primary: '#132a46', secondary: '#e9c46a', shorts: '#132a46', socks: '#132a46', gkPrimary: '#e76f51', gkSecondary: '#111111', numberColor: '#f5f5f5' }
      : { primary: '#f4f6f8', secondary: '#1b2d5b', shorts: '#1b2d5b', socks: '#f4f6f8', gkPrimary: '#2ec4b6', gkSecondary: '#111111', numberColor: '#1b2d5b' };
  }
  // Ensure GK kits stay clear of both outfield kits and of each other (Law 4). A replacement colour
  // is checked too; if no palette colour meets every constraint, take the one that comes closest.
  const outfield = [homeKit.primary, awayKit.primary];
  const minDist = (c: string, others: string[]) => Math.min(...others.map((o) => colorDistance(c, o)));
  const pickGk = (current: string, ok: (c: string) => boolean, score: (c: string) => number): string => {
    if (ok(current)) return current;
    return GK_PALETTE.find(ok) ?? GK_PALETTE.reduce((best, c) => (score(c) > score(best) ? c : best), GK_PALETTE[0]);
  };
  homeKit.gkPrimary = pickGk(
    homeKit.gkPrimary,
    (c) => minDist(c, outfield) >= GK_OUTFIELD_MIN,
    (c) => minDist(c, outfield),
  );
  awayKit.gkPrimary = pickGk(
    awayKit.gkPrimary,
    (c) => minDist(c, outfield) >= GK_OUTFIELD_MIN && colorDistance(c, homeKit.gkPrimary) >= GK_GK_MIN,
    (c) => Math.min(minDist(c, outfield), colorDistance(c, homeKit.gkPrimary) * (GK_OUTFIELD_MIN / GK_GK_MIN)),
  );
  return { homeKit, awayKit };
}
