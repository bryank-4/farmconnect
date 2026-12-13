import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import supabase from './backend/config/supabaseSetup.js';
import {
    createProduct,
    getProducts,
    updateProduct,
    deleteProduct,
} from './backend/services/backend.js';
import { signup, login, getCurrentUser, logout, resetPassword } from './backend/services/auth.js';
import { getOrders, updateOrder, createOrder } from './backend/services/orders.js';
import { createReview, getReviews } from './backend/services/reviews.js';
import { sendMessage, getMessages, markMessagesAsRead, getUnreadMessages, subscribeToMessages } from './backend/services/messages.js';
import { initiateMpesaPayment } from './backend/services/mpesa.js';
import adminRouter from './backend/routes/admin.js';

const app = express();

// Trust Vercel / reverse-proxy headers so express-rate-limit identifies real client IPs
app.set('trust proxy', 1);

const extractBearerToken = (req) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    return authHeader.split(' ')[1];
};

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1000,
    message: { error: 'Too many requests from this IP, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
});
app.use(limiter);

// CORS: allow configured origin, local dev, and Vercel deployment origins
const allowedOrigins = new Set(
    [
        process.env.CORS_ORIGIN || 'http://localhost:3000',
        process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null,
        process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : null,
        process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null,
    ].filter(Boolean)
);

app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin) || (process.env.VERCEL && origin.endsWith('.vercel.app'))) {
            return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json());

// Health check
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
});

// Auth routes
app.post('/api/auth/signup', async (req, res) => {
    const { email, password, role, name, location, phone_number } = req.body;
    try {
        const data = await signup(email, password, role, name, location, phone_number);
        res.status(201).json(data);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const data = await login(email, password);
        res.json(data);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

app.get('/api/auth/user', async (req, res) => {
    try {
        const token = extractBearerToken(req);
        const user = await getCurrentUser(token);
        res.json(user);
    } catch (error) {
        res.status(401).json({ error: error.message });
    }
});

app.post('/api/auth/logout', async (req, res) => {
    try {
        const token = extractBearerToken(req);
        await logout(token);
        res.status(204).send();
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

app.post('/api/auth/reset-password', async (req, res) => {
    const { email, redirectTo } = req.body;
    try {
        await resetPassword(email, redirectTo);
        res.status(200).json({ message: 'Password reset email sent successfully.' });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

// Products
app.post('/api/products', createProduct);
app.get('/api/products', getProducts);
app.put('/api/products/:id', updateProduct);
app.delete('/api/products/:id', deleteProduct);

// Orders
app.post('/api/orders', createOrder);
app.get('/api/orders', getOrders);
app.put('/api/orders/:id', updateOrder);

// Reviews
app.post('/api/reviews', createReview);
app.get('/api/reviews', getReviews);

// Messages
app.post('/api/messages', sendMessage);
app.get('/api/messages', getMessages);
app.post('/api/messages/mark-read', markMessagesAsRead);
app.get('/api/messages/unread', getUnreadMessages);
app.get('/api/messages/subscribe', subscribeToMessages);

// Authenticated M-Pesa STK Push initiation
app.post('/api/initiate-mpesa-payment', async (req, res) => {
    try {
        const token = extractBearerToken(req);
        if (!token) {
            return res.status(401).json({ error: 'Unauthorized: No token provided' });
        }
        const { data: { user }, error: authError } = await supabase.auth.getUser(token);
        if (authError || !user) {
            return res.status(401).json({ error: 'Unauthorized: Invalid token' });
        }

        const { phoneNumber, amount, orderIds } = req.body;
        const result = await initiateMpesaPayment({
            phoneNumber,
            amount,
            orderIds,
            userId: user.id,
        });
        res.json(result);
    } catch (error) {
        console.error('M-Pesa initiation error:', error);
        const status = error.message?.startsWith('Unauthorized') ? 403 : 500;
        res.status(status).json({ error: error.message || 'Payment initiation failed' });
    }
});

app.use('/api/admin', adminRouter);

const PORT = process.env.PORT || 3001;
if (!process.env.VERCEL) {
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
}

export default app;
