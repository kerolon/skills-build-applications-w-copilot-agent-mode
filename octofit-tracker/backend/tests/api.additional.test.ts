import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Activity, Team, User, Workout } from '../src/models/index.js';

let mongo: MongoMemoryServer;
const app = createApp();

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
}, 60_000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  await Promise.all([Activity.deleteMany({}), Team.deleteMany({}), User.deleteMany({}), Workout.deleteMany({})]);
});

async function createUserAndTeam(name: string, email: string, mascot: string, teamName = `${name} team`) {
  const team = await Team.create({ name: teamName, mascot, members: [] });
  const user = await User.create({ name, email, team: team._id, fitnessGoal: 'endurance' });
  await Team.updateOne({ _id: team._id }, { $addToSet: { members: user._id } });
  return { user, team };
}

describe('OctoFit API additional cases', () => {
  it('rejects invalid team details without creating a team', async () => {
    for (const body of [
      { name: ' ', mascot: 'Mona' },
      { name: 'Octocats', mascot: '' },
      { name: 'Octocats', mascot: 'Mona', members: ['not-an-id'] },
      { name: 'Octocats', mascot: 'Mona', members: 'not-an-array' },
    ]) {
      expect((await request(app).post('/api/teams').send(body)).status).toBe(400);
    }
    expect(await Team.countDocuments()).toBe(0);
  });
  it('includes teams without activities in the leaderboard', async () => {
    await Team.create({ name: 'Octocats', mascot: 'Mona' });
    const response = await request(app).get('/api/leaderboard');
    expect(response.status).toBe(200);
    expect(response.body.leaderboard).toEqual([{ teamName: 'Octocats', totalPoints: 0, rank: 1 }]);
  });
  it('uses recent activity when the goal has no matching workout and returns no unrelated suggestions', async () => {
    const { user, team } = await createUserAndTeam('Mona', 'mona@example.com', 'Mona');
    await Activity.create({ user: user._id, team: team._id, type: 'run', minutes: 20, points: 20, occurredAt: new Date() });
    await Workout.create({ title: 'Run', focus: 'run', minutes: 20, difficulty: 'easy' });
    const response = await request(app).get('/api/workouts/suggestions/mona%40example.com');
    expect(response.status).toBe(200);
    expect(response.body.suggestions[0]).toMatchObject({ focus: 'run', reason: expect.stringMatching(/run/i) });

    await Workout.deleteMany({});
    await Workout.create({ title: 'Strength Circuit', focus: 'strength', minutes: 30, difficulty: 'moderate' });
    const noMatch = await request(app).get('/api/workouts/suggestions/mona%40example.com');
    expect(noMatch.status).toBe(200);
    expect(noMatch.body.suggestions).toEqual([]);
  });
});
