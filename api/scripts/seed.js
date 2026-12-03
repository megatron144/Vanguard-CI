import 'dotenv/config';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { Tenant } from '../src/models/Tenant.js';

async function seed() {
  await mongoose.connect(config.MONGO_URI);

  const existing = await Tenant.findOne({ slug: 'demo' });
  if (existing) {
    console.log('Tenant "demo" already exists; skipping seed (idempotent).');
    await mongoose.disconnect();
    return;
  }

  const apiKey = process.env.DEMO_API_KEY || `vg_demo_${crypto.randomBytes(20).toString('hex')}`;
  const webhookSecret =
    process.env.DEMO_WEBHOOK_SECRET || crypto.randomBytes(24).toString('hex');
  const apiKeyHash = crypto.createHash('sha256').update(apiKey).digest('hex');

  await Tenant.create({
    name: 'Demo Organization',
    slug: 'demo',
    apiKeyHash,
    webhookSecret
  });

  console.log('=== Vanguard-CI Demo Tenant Provisioned ===');
  console.log('Tenant slug     : demo');
  console.log(`X-Vanguard-Key  : ${apiKey}`);
  console.log(`Webhook Secret  : ${webhookSecret}`);
  console.log('==========================================');

  await mongoose.disconnect();
}

seed().catch(async (err) => {
  console.error('Seed failed:', err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
