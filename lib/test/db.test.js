
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();

test('MongoDB Atlas connection succeeds', async () => {
  assert.ok(process.env.MONGO_URI, 'MONGO_URI must be configured');

  try {
    await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 10000,
    });

    assert.equal(mongoose.connection.readyState, 1);
    assert.ok(mongoose.connection.db);

    const result = await mongoose.connection.db.admin().ping();

    assert.equal(result.ok, 1);
  } finally {
    await mongoose.disconnect();
  }
});
