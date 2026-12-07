import { prisma } from '@/lib/prisma';
import { RoomStatus, TeamMemberRole } from '@prisma/client';
import { CreateTeamInput } from './types';

export async function createTeam(userId: string, roomId: string, input: CreateTeamInput) {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    include: {
      settings: true,
      teams: {
        include: { members: true },
      },
      members: true,
    },
  });

  if (!room) {
    throw new Error('Room not found');
  }

  // 1. Verify user is a member of this room
  const membership = room.members.find((m) => m.userId === userId);
  if (!membership) {
    throw new Error('You must join this room before creating a team');
  }

  // 2. Verify room status allows team formation
  if (room.status !== RoomStatus.WAITING && room.status !== RoomStatus.REGISTRATION_CLOSED) {
    throw new Error('Teams cannot be created after auction readiness is locked');
  }

  // 3. Verify max teams limit has not been reached
  if (room.teams.length >= room.maxTeams) {
    throw new Error(`This room has reached the maximum allowed limit of ${room.maxTeams} teams`);
  }

  // 4. Verify user is not already part of any team in this room
  const alreadyInTeam = room.teams.some((t) => t.members.some((m) => m.userId === userId));
  if (alreadyInTeam) {
    throw new Error('You are already a member of a team in this room. Leave your current team first.');
  }

  // 5. Verify team name is unique within this room
  const nameTrimmed = input.name.trim();
  const duplicateName = room.teams.some(
    (t) => t.name.toLowerCase() === nameTrimmed.toLowerCase()
  );
  if (duplicateName) {
    throw new Error(`A team named "${nameTrimmed}" already exists in this room`);
  }

  const initialPurse = room.settings?.initialPurse ?? 100.0;

  // 6. Create team and captain membership in transaction
  const team = await prisma.$transaction(async (tx) => {
    const newTeam = await tx.team.create({
      data: {
        roomId,
        name: nameTrimmed,
        badge: input.badge || null,
        purse: initialPurse,
        initialPurse,
        captainId: userId,
      },
    });

    await tx.teamMember.create({
      data: {
        teamId: newTeam.id,
        userId,
        role: TeamMemberRole.CAPTAIN,
      },
    });

    return newTeam;
  });

  return team;
}

export async function joinTeam(userId: string, teamId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: {
        include: {
          settings: true,
          members: true,
          teams: {
            include: { members: true },
          },
        },
      },
      members: true,
    },
  });

  if (!team) {
    throw new Error('Team not found');
  }

  // 1. Verify user is in room
  const isRoomMember = team.room.members.some((m) => m.userId === userId);
  if (!isRoomMember) {
    throw new Error('You must be a member of this room to join a team');
  }

  // 2. Verify room status
  if (team.room.status !== RoomStatus.WAITING && team.room.status !== RoomStatus.REGISTRATION_CLOSED) {
    throw new Error('Cannot join teams after auction preparation is finalized');
  }

  // 3. Verify user is not in another team in this room
  const alreadyInAnyTeam = team.room.teams.some((t) => t.members.some((m) => m.userId === userId));
  if (alreadyInAnyTeam) {
    throw new Error('You are already part of a team in this room');
  }

  // 4. Verify team collaborative capacity
  const maxMembers = team.room.settings?.maxMembersPerTeam ?? 1;
  if (team.members.length >= maxMembers) {
    throw new Error(`This team has reached its maximum roster capacity of ${maxMembers} member(s)`);
  }

  // 5. Add user to team
  const member = await prisma.teamMember.create({
    data: {
      teamId,
      userId,
      role: TeamMemberRole.MEMBER,
    },
  });

  return member;
}

export async function leaveTeam(userId: string, teamId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: true,
      members: {
        orderBy: { joinedAt: 'asc' },
      },
    },
  });

  if (!team) {
    throw new Error('Team not found');
  }

  // 1. Verify room status allows team modifications
  if (team.room.status !== RoomStatus.WAITING && team.room.status !== RoomStatus.REGISTRATION_CLOSED) {
    throw new Error('Cannot leave a team after auction preparation is finalized');
  }

  // 2. Verify user is in this team
  const currentMember = team.members.find((m) => m.userId === userId);
  if (!currentMember) {
    throw new Error('You are not a member of this team');
  }

  await prisma.$transaction(async (tx) => {
    if (team.members.length === 1) {
      // Sole member leaving -> delete the entire team
      await tx.team.delete({ where: { id: teamId } });
    } else {
      // Multiple members
      if (currentMember.role === TeamMemberRole.CAPTAIN) {
        // Auto-transfer captaincy to next member
        const nextCaptain = team.members.find((m) => m.userId !== userId);
        if (nextCaptain) {
          await tx.team.update({
            where: { id: teamId },
            data: { captainId: nextCaptain.userId },
          });
          await tx.teamMember.update({
            where: { id: nextCaptain.id },
            data: { role: TeamMemberRole.CAPTAIN },
          });
        }
      }

      await tx.teamMember.delete({
        where: { id: currentMember.id },
      });
    }
  });

  return true;
}

export async function transferCaptaincy(captainUserId: string, teamId: string, targetUserId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    include: {
      room: true,
      members: true,
    },
  });

  if (!team) {
    throw new Error('Team not found');
  }

  // 1. Verify room status
  if (team.room.status !== RoomStatus.WAITING && team.room.status !== RoomStatus.REGISTRATION_CLOSED) {
    throw new Error('Cannot transfer captaincy after auction preparation has locked');
  }

  // 2. Verify caller is current captain
  if (team.captainId !== captainUserId) {
    throw new Error('Unauthorized: Only current team captain can transfer captaincy');
  }

  // 3. Verify target is a member of this team
  const targetMember = team.members.find((m) => m.userId === targetUserId);
  if (!targetMember) {
    throw new Error('Target user is not a member of this team');
  }

  const currentCaptainMember = team.members.find((m) => m.userId === captainUserId);

  await prisma.$transaction(async (tx) => {
    await tx.team.update({
      where: { id: teamId },
      data: { captainId: targetUserId },
    });

    if (currentCaptainMember) {
      await tx.teamMember.update({
        where: { id: currentCaptainMember.id },
        data: { role: TeamMemberRole.MEMBER },
      });
    }

    await tx.teamMember.update({
      where: { id: targetMember.id },
      data: { role: TeamMemberRole.CAPTAIN },
    });
  });

  return true;
}
