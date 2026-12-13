import supabase from '../config/supabaseSetup.js';

const adminSupabase = supabase;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isValidUuid = (value) => typeof value === 'string' && UUID_REGEX.test(value);

const verifyToken = async (req) => {
    const authHeader = req.headers.authorization;
    let token = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
    } else if (typeof req.query?.token === 'string') {
        token = req.query.token;
    }

    if (!token) {
        throw new Error('Unauthorized: No token provided');
    }

    const { data: { user }, error } = await adminSupabase.auth.getUser(token);
    if (error || !user) {
        throw new Error('Unauthorized: Invalid token');
    }

    const { data: userData, error: userError } = await adminSupabase
        .from('users')
        .select('role, name')
        .eq('id', user.id)
        .single();
    if (userError || !userData) {
        throw new Error('User not found in database');
    }

    return { ...user, role: userData.role, name: userData.name };
};

// Send a message
async function sendMessage(req, res) {
    try {
        const user = await verifyToken(req);
        const { receiver_id, content, product_id } = req.body;

        if (user.role !== 'Buyer' && user.role !== 'Farmer') {
            throw new Error('Unauthorized: Only buyers and farmers can send messages');
        }

        if (!isValidUuid(receiver_id) || !isValidUuid(product_id) || !content || typeof content !== 'string' || content.trim().length === 0) {
            throw new Error('Invalid input: valid receiver_id, product_id, and non-empty content are required');
        }

        const { data: receiver, error: receiverError } = await adminSupabase
            .from('users')
            .select('id')
            .eq('id', receiver_id)
            .single();
        if (receiverError || !receiver) {
            throw new Error('Receiver not found');
        }

        const { data: product, error: productError } = await adminSupabase
            .from('products')
            .select('id')
            .eq('id', product_id)
            .single();
        if (productError || !product) {
            throw new Error('Product not found');
        }

        const { data, error } = await adminSupabase
            .from('messages')
            .insert({
                sender_id: user.id,
                receiver_id,
                content: content.trim(),
                status: 'sent',
                product_id,
            })
            .select('*, sender:users!sender_id(name), receiver:users!receiver_id(name)')
            .single();
        if (error) throw error;

        res.status(201).json(data);
    } catch (error) {
        console.error('Send message error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Fetch messages between two users for a specific product and update status to "delivered"
async function getMessages(req, res) {
    try {
        const user = await verifyToken(req);
        const { receiver_id, product_id } = req.query;

        if (!isValidUuid(receiver_id) || !isValidUuid(product_id)) {
            throw new Error('Valid Receiver ID and Product ID are required');
        }

        const { data, error } = await adminSupabase
            .from('messages')
            .select('*, sender:users!sender_id(name), receiver:users!receiver_id(name)')
            .or(
                `and(sender_id.eq.${user.id},receiver_id.eq.${receiver_id}),and(sender_id.eq.${receiver_id},receiver_id.eq.${user.id})`
            )
            .eq('product_id', product_id)
            .order('created_at', { ascending: true });
        if (error) throw error;

        const messagesToUpdate = (data || [])
            .filter((message) => message.receiver_id === user.id && message.status === 'sent')
            .map((message) => message.id);

        if (messagesToUpdate.length > 0) {
            const { error: updateError } = await adminSupabase
                .from('messages')
                .update({ status: 'delivered' })
                .in('id', messagesToUpdate)
                .eq('product_id', product_id);
            if (updateError) {
                console.error('Update message status error:', updateError);
            }
        }

        const normalizedData = (data || []).map((message) => ({
            id: message.id || '',
            sender_id: message.sender_id || '',
            receiver_id: message.receiver_id || '',
            content: message.content || '',
            sender_name: message.sender?.name || 'Unknown',
            receiver_name: message.receiver?.name || 'Unknown',
            created_at: message.created_at || '',
            status: messagesToUpdate.includes(message.id) ? 'delivered' : (message.status || 'sent'),
            product_id: message.product_id || '',
        }));

        res.json(normalizedData);
    } catch (error) {
        console.error('Fetch messages error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Mark messages as "read"
async function markMessagesAsRead(req, res) {
    try {
        const user = await verifyToken(req);
        const { sender_id, product_id } = req.body;

        if (!isValidUuid(sender_id) || !isValidUuid(product_id)) {
            throw new Error('Valid Sender ID and Product ID are required');
        }

        const { error } = await adminSupabase
            .from('messages')
            .update({ status: 'read' })
            .eq('sender_id', sender_id)
            .eq('receiver_id', user.id)
            .eq('product_id', product_id)
            .in('status', ['sent', 'delivered']);
        if (error) throw error;

        res.status(200).json({ message: 'Messages marked as read' });
    } catch (error) {
        console.error('Mark messages as read error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Fetch unread messages count and snippets for notifications
async function getUnreadMessages(req, res) {
    try {
        const user = await verifyToken(req);

        const { data, error } = await adminSupabase
            .from('messages')
            .select(`
                id,
                sender_id,
                content,
                created_at,
                status,
                product_id,
                sender:users!sender_id(name),
                products!product_id(name)
            `)
            .eq('receiver_id', user.id)
            .in('status', ['sent', 'delivered'])
            .order('created_at', { ascending: false });

        if (error) throw error;

        const groupedMessages = (data || []).reduce((acc, message) => {
            const key = `${message.sender_id}_${message.product_id}`;
            if (!acc[key]) {
                acc[key] = {
                    sender_id: message.sender_id,
                    sender_name: message.sender?.name || 'Unknown',
                    product_id: message.product_id,
                    product_name: message.products?.name || 'Unknown Product',
                    latest_message: message.content,
                    created_at: message.created_at,
                    unread_count: 1,
                };
            } else {
                acc[key].unread_count += 1;
                if (new Date(message.created_at) > new Date(acc[key].created_at)) {
                    acc[key].latest_message = message.content;
                    acc[key].created_at = message.created_at;
                }
            }
            return acc;
        }, {});

        const notifications = Object.values(groupedMessages).map((notification) => ({
            sender_id: notification.sender_id,
            sender_name: notification.sender_name,
            product_id: notification.product_id,
            product_name: notification.product_name,
            message_snippet: notification.latest_message.length > 50
                ? `${notification.latest_message.substring(0, 47)}...`
                : notification.latest_message,
            created_at: notification.created_at,
            unread_count: notification.unread_count,
        }));

        const totalUnread = notifications.reduce((sum, notif) => sum + notif.unread_count, 0);

        res.json({
            total_unread: totalUnread,
            notifications,
        });
    } catch (error) {
        console.error('Fetch unread messages error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Real-time message subscription using Server-Sent Events
async function subscribeToMessages(req, res) {
    let user;
    try {
        user = await verifyToken(req);
    } catch (error) {
        return res.status(401).json({ error: error.message });
    }

    const { receiver_id, product_id } = req.query;
    if (!isValidUuid(receiver_id) || !isValidUuid(product_id)) {
        return res.status(400).json({ error: 'Valid Receiver ID and Product ID are required' });
    }

    const { data: receiverProfile } = await adminSupabase
        .from('users')
        .select('name')
        .eq('id', receiver_id)
        .maybeSingle();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const channel = adminSupabase
        .channel(`messages_${user.id}_${receiver_id}_${product_id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
            const isMatch =
                ((payload.new.sender_id === user.id && payload.new.receiver_id === receiver_id) ||
                    (payload.new.receiver_id === user.id && payload.new.sender_id === receiver_id)) &&
                payload.new.product_id === product_id;

            if (isMatch) {
                const isSelf = payload.new.sender_id === user.id;
                const normalizedMessage = {
                    id: payload.new.id || '',
                    sender_id: payload.new.sender_id || '',
                    receiver_id: payload.new.receiver_id || '',
                    content: payload.new.content || '',
                    sender_name: isSelf ? (user.name || 'Unknown') : (receiverProfile?.name || 'Unknown'),
                    receiver_name: isSelf ? (receiverProfile?.name || 'Unknown') : (user.name || 'Unknown'),
                    created_at: payload.new.created_at || '',
                    status: payload.new.status || 'sent',
                    product_id: payload.new.product_id || '',
                };
                res.write(`event: message\ndata: ${JSON.stringify(normalizedMessage)}\n\n`);
            }
        })
        .subscribe();

    req.on('close', () => {
        adminSupabase.removeChannel(channel);
        res.end();
    });
}

export { sendMessage, getMessages, markMessagesAsRead, getUnreadMessages, subscribeToMessages };
