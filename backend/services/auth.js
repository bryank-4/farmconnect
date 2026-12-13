import supabase, { createAnonClient } from '../config/supabaseSetup.js';

const ALLOWED_SIGNUP_ROLES = ['Buyer', 'Farmer'];

// Signup with strict role validation
async function signup(email, password, role, name, location, phone_number = null) {
    const normalizedRole = ALLOWED_SIGNUP_ROLES.includes(role) ? role : 'Buyer';
    const anonClient = createAnonClient();

    const { data, error } = await anonClient.auth.signUp({
        email,
        password,
        options: {
            data: {
                role: normalizedRole,
                name,
                location,
                phone_number,
            },
        },
    });
    if (error) throw error;

    // Ensure profile row exists in public.users (idempotent with DB trigger)
    if (data.user) {
        const { error: upsertError } = await supabase
            .from('users')
            .upsert(
                {
                    id: data.user.id,
                    email,
                    role: normalizedRole,
                    name,
                    location,
                    phone_number,
                },
                { onConflict: 'id' }
            );
        if (upsertError) throw upsertError;
    }

    return data;
}

// Login using an isolated per-request client (never mutates singleton admin client)
async function login(email, password) {
    const anonClient = createAnonClient();
    const { data, error } = await anonClient.auth.signInWithPassword({
        email,
        password,
    });
    if (error) throw error;
    return data;
}

// Get current user from Bearer JWT token
async function getCurrentUser(token) {
    if (!token) throw new Error('Unauthorized: No token provided');

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) throw new Error('Unauthorized: Invalid token');

    const { data: userData, error } = await supabase
        .from('users')
        .select('id, email, role, name, location, phone_number')
        .eq('id', user.id)
        .single();
    if (error) throw error;

    return userData;
}

// Logout caller's session by JWT token
async function logout(token) {
    if (!token) return;
    const { error } = await supabase.auth.admin.signOut(token);
    if (error) throw error;
}

// Reset Password
async function resetPassword(email, redirectTo) {
    const anonClient = createAnonClient();
    const { data, error } = await anonClient.auth.resetPasswordForEmail(email, {
        redirectTo,
    });
    if (error) throw error;
    return data;
}

export { signup, login, getCurrentUser, logout, resetPassword };
