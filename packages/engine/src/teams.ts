import type { BatHand, BowlingStyle, Player, PlayerRole, Team } from './types.ts';

/**
 * Every team and player is invented. With real players, a language model could "remember"
 * real-world numbers and present them as facts about this match.
 */
type Row = [
  name: string,
  role: PlayerRole,
  hand: BatHand,
  batting: number,
  bowling: number,
  style: BowlingStyle | null,
];

function squad(teamId: string, rows: Row[]): Player[] {
  return rows.map(([name, role, batHand, batting, bowling, bowlingStyle], index) => ({
    id: `${teamId}-${index + 1}`,
    name,
    role,
    batHand,
    batting,
    bowling,
    bowlingStyle,
  }));
}

export const TEAMS: readonly Team[] = [
  {
    id: 'comets',
    name: 'Deccan Comets',
    shortName: 'DCC',
    color: '#FF7A1A',
    players: squad('comets', [
      ['Vihaan Kulkarni', 'batter', 'right', 82, 0, null],
      ['Rehan Mirza', 'batter', 'left', 80, 0, null],
      ['Aarush Nambiar', 'batter', 'right', 90, 0, null],
      ['Tejas Bhonsle', 'batter', 'right', 81, 0, null],
      ['Zubin Contractor', 'keeper', 'left', 77, 0, null],
      ['Devraj Solanki', 'allrounder', 'right', 73, 68, 'medium'],
      ['Ishaan Tamhane', 'allrounder', 'left', 61, 76, 'spin'],
      ['Farhan Qazi', 'bowler', 'right', 40, 82, 'fast'],
      ['Nikhil Gowda', 'bowler', 'right', 28, 80, 'spin'],
      ['Samar Dhillon', 'bowler', 'left', 17, 88, 'fast'],
      ['Yash Pednekar', 'bowler', 'right', 11, 78, 'fast'],
    ]),
  },
  {
    id: 'tuskers',
    name: 'Bengal Tuskers',
    shortName: 'BGT',
    color: '#19B5A5',
    players: squad('tuskers', [
      ['Aniket Sarkar', 'batter', 'right', 83, 0, null],
      ["Rohan D'Costa", 'batter', 'left', 79, 0, null],
      ['Kabir Ahluwalia', 'batter', 'right', 88, 0, null],
      ['Shaurya Rathore', 'batter', 'right', 80, 0, null],
      ['Manav Iyengar', 'keeper', 'left', 76, 0, null],
      ['Arnav Lahiri', 'allrounder', 'right', 72, 70, 'medium'],
      ['Jai Thakkar', 'allrounder', 'right', 60, 75, 'spin'],
      ['Imaad Lodhi', 'bowler', 'left', 38, 83, 'fast'],
      ['Pranav Oommen', 'bowler', 'right', 26, 79, 'spin'],
      ['Harkirat Bains', 'bowler', 'right', 15, 87, 'fast'],
      ['Luv Mahato', 'bowler', 'left', 10, 80, 'medium'],
    ]),
  },
];

const teamsById = new Map(TEAMS.map((team) => [team.id, team]));
const playersById = new Map(TEAMS.flatMap((team) => team.players.map((p) => [p.id, p] as const)));

export function teamById(id: string): Team {
  const team = teamsById.get(id);
  if (!team) throw new Error(`Unknown team: ${id}`);
  return team;
}

export function playerById(id: string): Player {
  const player = playersById.get(id);
  if (!player) throw new Error(`Unknown player: ${id}`);
  return player;
}

/** Which team a player is in, by id. Ids look like "comets-3". */
export const teamOf = (playerId: string): string => playerId.slice(0, playerId.lastIndexOf('-'));
