import express from 'express';
import supabase from '../config/supabaseSetup.js';

const router = express.Router();

// Ban a user (delete from public.users and auth.users)
router.post('/ban-user', async (req, res) => {
    const { userId } = req.body;

    if (!userId) {
        return res.status(400).json({ error: 'User ID is required' });
    }

    try {
        const authHeader = req.headers.authorization;
        const token = authHeader && authHeader.split(' ')[1];
        if (!token) {
            return res.status(401).json({ error: 'Authorization token required' });
        }

        const { data: { user }, error: userError } = await supabase.auth.getUser(token);
        if (userError || !user) {
            return res.status(401).json({ error: 'Invalid token or user not found' });
        }

        if (user.id === userId) {
            return res.status(400).json({ error: 'Admins cannot ban their own account' });
        }

        const { data: userData, error: roleError } = await supabase
            .from('users')
            .select('role')
            .eq('id', user.id)
            .single();
        if (roleError || !userData) {
            return res.status(403).json({ error: 'Unable to verify user role' });
        }

        if (userData.role !== 'Admin') {
            return res.status(403).json({ error: 'Admin access required' });
        }

        // Step 1: Delete from public.users first (cascades products/carts/favorites/messages/reviews, nullifies orders)
        const { error: dbError } = await supabase
            .from('users')
            .delete()
            .eq('id', userId);
        if (dbError) throw dbError;

        // Step 2: Delete from auth.users (ignore "User not found" for legacy public-only rows)
        const { error: authError } = await supabase.auth.admin.deleteUser(userId);
        if (authError && !/not found/i.test(authError.message || '')) {
            throw authError;
        }

        res.status(200).json({ message: 'User banned successfully' });
    } catch (error) {
        console.error('Ban user error:', error);
        res.status(500).json({ error: error.message || 'Internal server error' });
    }
});

export default router;
