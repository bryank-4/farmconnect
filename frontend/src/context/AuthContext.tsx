// frontend/src/context/AuthContext.tsx
import React, { createContext, useState, useEffect, ReactNode } from 'react';
import { supabase } from '../utils/supabase';

interface User {
    id: string;
    email: string;
    role: string;
    name: string;
    location: string;
    phone_number?: string;
}

interface AuthContextType {
    user: User | null;
    loading: boolean;
    logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let isMounted = true;

        const loadProfile = async (userId: string) => {
            const { data, error } = await supabase
                .from('users')
                .select('id, email, role, name, location, phone_number')
                .eq('id', userId)
                .maybeSingle();

            if (!isMounted) return;
            if (error) {
                console.error('Error fetching user profile:', error);
                setUser(null);
            } else {
                setUser((data as User) || null);
            }
        };

        const fetchUser = async () => {
            try {
                const { data: { user: authUser } } = await supabase.auth.getUser();
                if (authUser) {
                    await loadProfile(authUser.id);
                } else if (isMounted) {
                    setUser(null);
                }
            } finally {
                if (isMounted) setLoading(false);
            }
        };

        fetchUser();

        const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
            if (session?.user) {
                loadProfile(session.user.id).finally(() => {
                    if (isMounted) setLoading(false);
                });
            } else if (isMounted) {
                setUser(null);
                setLoading(false);
            }
        });

        return () => {
            isMounted = false;
            authListener.subscription.unsubscribe();
        };
    }, []);

    const logout = async () => {
        await supabase.auth.signOut();
        setUser(null);
        window.location.href = '/';
    };

    return (
        <AuthContext.Provider value={{ user, loading, logout }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = React.useContext(AuthContext);
    if (!context) throw new Error('useAuth must be used within an AuthProvider');
    return context;
};
