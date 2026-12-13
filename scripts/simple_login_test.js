import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

console.log('Testing login with ANON key (same as frontend)...\n');

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

async function testLogin() {
    const testEmail = 'admin1@example.com';
    const testPassword = 'TempPassword123!';

    console.log(`Email: ${testEmail}`);
    console.log(`Password: ${testPassword}`);
    console.log(`Supabase URL: ${SUPABASE_URL}\n`);

    console.log('Attempting login...');

    const { data, error } = await supabase.auth.signInWithPassword({
        email: testEmail,
        password: testPassword
    });

    if (error) {
        console.log(`\n❌ LOGIN FAILED`);
        console.log(`Error: ${error.message}`);
        console.log(`Status: ${error.status}`);
        console.log(`\nThis is the SAME error the frontend is getting.`);
    } else {
        console.log(`\n✅ LOGIN SUCCESSFUL!`);
        console.log(`User ID: ${data.user.id}`);
        console.log(`Email: ${data.user.email}`);
        console.log(`\nThe frontend should work too!`);
    }
}

testLogin();
