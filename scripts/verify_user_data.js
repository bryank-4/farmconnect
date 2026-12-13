import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { fileURLToPath } from 'url';

const { Client } = pg;

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
});

const authFile = path.join(__dirname, '..', 'temp_auth.txt');
let password;
try {
    password = fs.readFileSync(authFile, 'utf8').trim();
} catch (e) {
    console.error('Could not read temp_auth.txt');
    process.exit(1);
}

const encodedPassword = encodeURIComponent(password);
const connectionString = `postgres://postgres.bwoplpubgeglssfwswbl:${encodedPassword}@aws-1-eu-west-1.pooler.supabase.com:6543/postgres`;

const dbClient = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
});

async function verifyUserData() {
    try {
        await dbClient.connect();

        const testEmail = 'admin1@example.com';
        const testPassword = 'TempPassword123!';

        console.log('=== Checking User Data Consistency ===\n');

        // 1. Check auth.users via API
        console.log('1. Checking Auth System (via API):');
        const { data: { users }, error: listError } = await supabase.auth.admin.listUsers();

        if (listError) {
            console.error('Error listing users:', listError.message);
            return;
        }

        const authUser = users.find(u => u.email === testEmail);

        if (!authUser) {
            console.log(`   ✗ User not found in auth system`);
            return;
        }

        console.log(`   ✓ Email: ${authUser.email}`);
        console.log(`   ✓ Auth ID: ${authUser.id}`);
        console.log(`   ✓ Email confirmed: ${authUser.email_confirmed_at ? 'Yes' : 'No'}`);
        console.log(`   ✓ Created: ${authUser.created_at}`);

        // 2. Check public.users
        console.log('\n2. Checking Public Users Table:');
        const publicResult = await dbClient.query(
            'SELECT id, email, role, name FROM public.users WHERE email = $1',
            [testEmail]
        );

        if (publicResult.rows.length === 0) {
            console.log(`   ✗ User not found in public.users`);
        } else {
            const publicUser = publicResult.rows[0];
            console.log(`   ✓ Email: ${publicUser.email}`);
            console.log(`   ✓ Public ID: ${publicUser.id}`);
            console.log(`   ✓ Role: ${publicUser.role}`);
            console.log(`   ✓ Name: ${publicUser.name}`);

            // Check if IDs match
            console.log('\n3. ID Consistency Check:');
            if (authUser.id === publicUser.id) {
                console.log(`   ✓ IDs MATCH: ${authUser.id}`);
            } else {
                console.log(`   ✗ ID MISMATCH!`);
                console.log(`     Auth ID:   ${authUser.id}`);
                console.log(`     Public ID: ${publicUser.id}`);
            }
        }

        // 3. Test login
        console.log('\n4. Testing Login:');
        const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
            email: testEmail,
            password: testPassword
        });

        if (signInError) {
            console.log(`   ✗ Login FAILED: ${signInError.message}`);
            console.log(`   Error status: ${signInError.status}`);
        } else {
            console.log(`   ✓ Login SUCCESSFUL!`);
            console.log(`   User ID from session: ${signInData.user?.id}`);
        }

        console.log('\n=== Summary ===');
        if (!signInError) {
            console.log('✅ Everything is working correctly!');
            console.log('The issue might be with the frontend, not the backend.');
        } else {
            console.log('❌ Login is failing on the backend too.');
            console.log('This needs to be fixed before frontend will work.');
        }

    } catch (err) {
        console.error('Error:', err.message);
    } finally {
        await dbClient.end();
    }
}

verifyUserData();
