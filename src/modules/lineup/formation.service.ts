import { Formation, PlayerPosition } from '@prisma/client';
import { FormationConfig, PitchSlot } from './types';
import { isPlayerEligibleForPosition } from '../players/rating-pricing';

export const FORMATIONS_MAP: Record<Formation, FormationConfig> = {
  F_433: {
    id: Formation.F_433,
    code: '4-3-3',
    displayName: '4-3-3 Attack',
    category: '4-DEFENDER',
    description: 'Dynamic wide attacking formation with two inverted wingers, a central pivot, and overlapping full-backs.',
    defenderCount: 4,
    midfielderCount: 3,
    attackerCount: 3,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cdm', roleName: 'Defensive Midfield', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 32, pitchCoordinateY: 58, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 68, pitchCoordinateY: 58, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Wing', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 18, pitchCoordinateY: 78, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Wing', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 82, pitchCoordinateY: 78, isGoalkeeper: false },
    ],
  },
  F_442: {
    id: Formation.F_442,
    code: '4-4-2',
    displayName: '4-4-2 Classic',
    category: '4-DEFENDER',
    description: 'Traditional English double-bank formation providing balanced defensive solidity and dual striking threats.',
    defenderCount: 4,
    midfielderCount: 4,
    attackerCount: 2,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Midfield', label: 'LM', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 16, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 54, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 54, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Midfield', label: 'RM', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 84, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'st1', roleName: 'Left Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 38, pitchCoordinateY: 86, isGoalkeeper: false },
      { slotId: 'st2', roleName: 'Right Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 62, pitchCoordinateY: 86, isGoalkeeper: false },
    ],
  },
  F_4231: {
    id: Formation.F_4231,
    code: '4-2-3-1',
    displayName: '4-2-3-1 Wide',
    category: '4-DEFENDER',
    description: 'Modern tactical masterclass with a double-pivot shield supporting a creative playmaker and wide runners.',
    defenderCount: 4,
    midfielderCount: 5,
    attackerCount: 1,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cdm1', roleName: 'Left Defensive Midfield', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'cdm2', roleName: 'Right Defensive Midfield', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Wing', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 18, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'cam', roleName: 'Attacking Midfield (No. 10)', assignedPosition: PlayerPosition.CAM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Wing', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 82, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Solo Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
  F_4141: {
    id: Formation.F_4141,
    code: '4-1-4-1',
    displayName: '4-1-4-1 Controlled',
    category: '4-DEFENDER',
    description: 'Possession-oriented system with a lone defensive anchor and a flat four midfield.',
    defenderCount: 4,
    midfielderCount: 5,
    attackerCount: 1,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cdm', roleName: 'Anchor Pivot', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 42, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Midfield', label: 'LM', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 16, pitchCoordinateY: 64, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 62, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 62, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Midfield', label: 'RM', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 84, pitchCoordinateY: 64, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
  F_4321: {
    id: Formation.F_4321,
    code: '4-3-2-1',
    displayName: '4-3-2-1 Christmas Tree',
    category: '4-DEFENDER',
    description: 'Carlo Ancelotti tactical classic with three central battlers feeding dual playmakers behind a lone poacher.',
    defenderCount: 4,
    midfielderCount: 5,
    attackerCount: 1,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Back', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 38, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 62, pitchCoordinateY: 24, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Back', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 26, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Mezzala', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 28, pitchCoordinateY: 50, isGoalkeeper: false },
      { slotId: 'cdm', roleName: 'Regista / Deep Pivot', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Mezzala', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 72, pitchCoordinateY: 50, isGoalkeeper: false },
      { slotId: 'cam1', roleName: 'Left Trequartista', assignedPosition: PlayerPosition.CAM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 36, pitchCoordinateY: 72, isGoalkeeper: false },
      { slotId: 'cam2', roleName: 'Right Trequartista', assignedPosition: PlayerPosition.CAM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 64, pitchCoordinateY: 72, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
  F_352: {
    id: Formation.F_352,
    code: '3-5-2',
    displayName: '3-5-2 Wing-Backs',
    category: '3-DEFENDER',
    description: 'Dynamic Italian 3-man backline with tireless wing-backs dominating both touchlines and a strike tandem.',
    defenderCount: 3,
    midfielderCount: 5,
    attackerCount: 2,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 26, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Sweeper / Central CB', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 74, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 12, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cdm', roleName: 'Central Pivot', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 44, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 88, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 35, pitchCoordinateY: 60, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 65, pitchCoordinateY: 60, isGoalkeeper: false },
      { slotId: 'st1', roleName: 'Left Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 38, pitchCoordinateY: 86, isGoalkeeper: false },
      { slotId: 'st2', roleName: 'Right Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 62, pitchCoordinateY: 86, isGoalkeeper: false },
    ],
  },
  F_343: {
    id: Formation.F_343,
    code: '3-4-3',
    displayName: '3-4-3 Total Football',
    category: '3-DEFENDER',
    description: 'Johan Cruyff Dutch philosophy with maximum attacking width and diamond passing lanes.',
    defenderCount: 3,
    midfielderCount: 4,
    attackerCount: 3,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 26, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central CB', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 74, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Winger', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 18, pitchCoordinateY: 80, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Centre Forward', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Winger', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 82, pitchCoordinateY: 80, isGoalkeeper: false },
    ],
  },
  F_3421: {
    id: Formation.F_3421,
    code: '3-4-2-1',
    displayName: '3-4-2-1 Box Midfield',
    category: '3-DEFENDER',
    description: 'Bayer Leverkusen / Chelsea modern shape with dual tens creating numerical overload in half-spaces.',
    defenderCount: 3,
    midfielderCount: 6,
    attackerCount: 1,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 26, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central CB', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 74, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Pivot', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 48, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Pivot', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 48, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cam1', roleName: 'Left Attacking Mid', assignedPosition: PlayerPosition.CAM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 35, pitchCoordinateY: 72, isGoalkeeper: false },
      { slotId: 'cam2', roleName: 'Right Attacking Mid', assignedPosition: PlayerPosition.CAM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 65, pitchCoordinateY: 72, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Target Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
  F_3412: {
    id: Formation.F_3412,
    code: '3-4-1-2',
    displayName: '3-4-1-2 Trequartista',
    category: '3-DEFENDER',
    description: 'Fluid Italian setup feeding a gifted central playmaker behind two aggressive running strikers.',
    defenderCount: 3,
    midfielderCount: 5,
    attackerCount: 2,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 26, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central CB', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 74, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 14, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 50, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 50, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 86, pitchCoordinateY: 52, isGoalkeeper: false },
      { slotId: 'cam', roleName: 'Attacking Midfield (No. 10)', assignedPosition: PlayerPosition.CAM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 70, isGoalkeeper: false },
      { slotId: 'st1', roleName: 'Left Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 38, pitchCoordinateY: 86, isGoalkeeper: false },
      { slotId: 'st2', roleName: 'Right Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 62, pitchCoordinateY: 86, isGoalkeeper: false },
    ],
  },
  F_532: {
    id: Formation.F_532,
    code: '5-3-2',
    displayName: '5-3-2 Catenaccio',
    category: '5-DEFENDER',
    description: 'Impenetrable defensive fortress with three commanding central defenders and rapid counter-attacking outlets.',
    defenderCount: 5,
    midfielderCount: 3,
    attackerCount: 2,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 12, pitchCoordinateY: 32, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 30, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central Stopper', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 70, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 88, pitchCoordinateY: 32, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 30, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'cdm', roleName: 'Central Shield', assignedPosition: PlayerPosition.CDM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 50, pitchCoordinateY: 48, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 70, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'st1', roleName: 'Left Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 38, pitchCoordinateY: 86, isGoalkeeper: false },
      { slotId: 'st2', roleName: 'Right Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 62, pitchCoordinateY: 86, isGoalkeeper: false },
    ],
  },
  F_541: {
    id: Formation.F_541,
    code: '5-4-1',
    displayName: '5-4-1 Solid Block',
    category: '5-DEFENDER',
    description: 'Resilient low-block defensive system denying opposition space between the lines.',
    defenderCount: 5,
    midfielderCount: 4,
    attackerCount: 1,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 12, pitchCoordinateY: 32, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 30, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central Stopper', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 70, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 88, pitchCoordinateY: 32, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Midfield', label: 'LM', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 16, pitchCoordinateY: 62, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 56, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Midfield', label: 'RM', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 84, pitchCoordinateY: 62, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Target Man', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
    ],
  },
  F_523: {
    id: Formation.F_523,
    code: '5-2-3',
    displayName: '5-2-3 Wing Attack',
    category: '5-DEFENDER',
    description: 'Combines a sturdy five-player defensive foundation with a blistering three-pronged attacking frontline.',
    defenderCount: 5,
    midfielderCount: 2,
    attackerCount: 3,
    slots: [
      { slotId: 'gk', roleName: 'Goalkeeper', assignedPosition: PlayerPosition.GK, positionGroup: 'GOALKEEPER', pitchCoordinateX: 50, pitchCoordinateY: 10, isGoalkeeper: true },
      { slotId: 'lb', roleName: 'Left Wing-Back', label: 'LWB', assignedPosition: PlayerPosition.LB, positionGroup: 'DEFENDER', pitchCoordinateX: 12, pitchCoordinateY: 32, isGoalkeeper: false },
      { slotId: 'cb1', roleName: 'Left Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 30, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'cb2', roleName: 'Central Stopper', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 50, pitchCoordinateY: 23, isGoalkeeper: false },
      { slotId: 'cb3', roleName: 'Right Centre Back', assignedPosition: PlayerPosition.CB, positionGroup: 'DEFENDER', pitchCoordinateX: 70, pitchCoordinateY: 25, isGoalkeeper: false },
      { slotId: 'rb', roleName: 'Right Wing-Back', label: 'RWB', assignedPosition: PlayerPosition.RB, positionGroup: 'DEFENDER', pitchCoordinateX: 88, pitchCoordinateY: 32, isGoalkeeper: false },
      { slotId: 'cm1', roleName: 'Left Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 38, pitchCoordinateY: 54, isGoalkeeper: false },
      { slotId: 'cm2', roleName: 'Right Central Midfield', assignedPosition: PlayerPosition.CM, positionGroup: 'MIDFIELDER', pitchCoordinateX: 62, pitchCoordinateY: 54, isGoalkeeper: false },
      { slotId: 'lw', roleName: 'Left Wing', assignedPosition: PlayerPosition.LW, positionGroup: 'ATTACKER', pitchCoordinateX: 18, pitchCoordinateY: 78, isGoalkeeper: false },
      { slotId: 'st', roleName: 'Striker', assignedPosition: PlayerPosition.ST, positionGroup: 'ATTACKER', pitchCoordinateX: 50, pitchCoordinateY: 88, isGoalkeeper: false },
      { slotId: 'rw', roleName: 'Right Wing', assignedPosition: PlayerPosition.RW, positionGroup: 'ATTACKER', pitchCoordinateX: 82, pitchCoordinateY: 78, isGoalkeeper: false },
    ],
  },
};

export function getFormationConfig(formation: Formation): FormationConfig {
  const config = FORMATIONS_MAP[formation];
  if (!config) {
    throw new Error(`Unsupported formation: ${formation}`);
  }
  return config;
}

export function getAllFormations(): FormationConfig[] {
  return Object.values(FORMATIONS_MAP);
}

/** The position code the pitch shows for a place (LM/RM/LWB/RWB where the stored position differs). */
export function slotLabel(slot: Pick<PitchSlot, 'assignedPosition' | 'label'>): string {
  return slot.label ?? slot.assignedPosition;
}

/**
 * Checks whether a player is eligible to play in a specific pitch slot.
 * Enforces primary and eligible secondary position compatibility.
 */
export function isSlotCompatible(
  slot: PitchSlot,
  player: { primaryPosition: PlayerPosition; secondaryPosition?: PlayerPosition | null }
): boolean {
  // Goalkeeper strict enforcement
  if (slot.isGoalkeeper) {
    return player.primaryPosition === PlayerPosition.GK || player.secondaryPosition === PlayerPosition.GK;
  }

  // Non-goalkeepers cannot play in GK slot, and GKs cannot play outfield
  if (player.primaryPosition === PlayerPosition.GK && !slot.isGoalkeeper) {
    return false;
  }

  // Exact position eligibility match (primary or secondary)
  return isPlayerEligibleForPosition(player, slot.assignedPosition);
}
