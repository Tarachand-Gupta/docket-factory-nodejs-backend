/**
 * Seed a pre-verified test user so you can log in against the real backend
 * without the email/OTP step.
 *
 *   node scripts/seed-test-user.js
 *
 * Idempotent: re-running re-hashes the password and re-verifies the account.
 * Credentials can be overridden via env: TEST_EMAIL, TEST_PASSWORD.
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const EMAIL = process.env.TEST_EMAIL || 'tester@docket.ai';
const PASSWORD = process.env.TEST_PASSWORD || 'Test1234!';

(async () => {
  try {
    const password = await bcrypt.hash(PASSWORD, 10);
    const user = await prisma.user.upsert({
      where: { email: EMAIL },
      update: {
        password,
        is_email_verified: true, // skip the OTP gate in login()
      },
      create: {
        first_name: 'Test',
        last_name: 'User',
        email: EMAIL,
        company_name: 'Docket QA',
        password,
        is_email_verified: true,
        credits: 100.0,
      },
    });

    console.log('✅ Test user ready:');
    console.log('   id       :', user.id);
    console.log('   email    :', EMAIL);
    console.log('   password :', PASSWORD);
    console.log('   verified :', user.is_email_verified);
    console.log('   (no onboarding row → you start at onboarding Step 1)');
  } catch (err) {
    console.error('❌ Failed to seed test user:', err.message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
})();
