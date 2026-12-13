// backend/services/orders.js
import supabase from '../config/supabaseSetup.js';

const verifyToken = async (req) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new Error('Unauthorized: No token provided');
    }
    const token = authHeader.split(' ')[1];
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) throw new Error('Unauthorized: Invalid token');

    const { data: userData } = await supabase
        .from('users')
        .select('role')
        .eq('id', user.id)
        .single();

    return { ...user, role: userData?.role || null };
};

const normalizeKenyanPhone = (phone) => {
    if (!phone) return null;
    const digits = String(phone).replace(/\D/g, '');
    if (digits.startsWith('0') && digits.length === 10) {
        return `254${digits.slice(1)}`;
    }
    if (digits.startsWith('254') && digits.length === 12) {
        return digits;
    }
    return null;
};

const validateBillingDetails = (billingDetails) => {
    if (!billingDetails || typeof billingDetails !== 'object') {
        throw new Error('Billing details are required');
    }
    const requiredFields = ['fullName', 'phoneNumber', 'email'];
    for (const field of requiredFields) {
        if (!billingDetails[field] || !String(billingDetails[field]).trim()) {
            throw new Error(`Missing billing detail: ${field}`);
        }
    }
    const normalizedPhone = normalizeKenyanPhone(billingDetails.phoneNumber);
    if (!normalizedPhone) {
        throw new Error('Invalid phone number format. Use 07XXXXXXXX, +2547XXXXXXXX, or 2547XXXXXXXX.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billingDetails.email)) {
        throw new Error('Invalid email format.');
    }
    return normalizedPhone;
};

// Create order(s) from cart with server-side price & stock validation
async function createOrder(req, res) {
    try {
        const user = await verifyToken(req);
        const { items, billingDetails } = req.body;

        if (!items || !Array.isArray(items) || items.length === 0) {
            throw new Error('Invalid cart items');
        }

        const normalizedPhone = validateBillingDetails(billingDetails);

        // Aggregate requested quantities per product to prevent multi-line over-ordering
        const qtyByProduct = new Map();
        for (const item of items) {
            const qty = Number(item.quantity);
            if (!item.product_id || !Number.isInteger(qty) || qty <= 0) {
                throw new Error('Each cart item must have a valid product_id and positive integer quantity');
            }
            qtyByProduct.set(item.product_id, (qtyByProduct.get(item.product_id) || 0) + qty);
        }

        const productIds = Array.from(qtyByProduct.keys());
        const { data: products, error: productError } = await supabase
            .from('products')
            .select('id, name, stock, farmer_id, price, status')
            .in('id', productIds);
        if (productError) throw productError;

        const productMap = new Map((products || []).map((p) => [p.id, p]));
        let totalAmount = 0;

        for (const [productId, totalQty] of qtyByProduct.entries()) {
            const product = productMap.get(productId);
            if (!product) throw new Error(`Product not found: ${productId}`);
            if (product.status !== 'active') throw new Error(`Product is currently unavailable: ${product.name}`);
            if (product.stock < totalQty) {
                throw new Error(`Insufficient stock for ${product.name} (available: ${product.stock})`);
            }
        }

        const enrichedItems = items.map((item) => {
            const product = productMap.get(item.product_id);
            const qty = Number(item.quantity);
            const orderAmount = Number(product.price) * qty;
            totalAmount += orderAmount;
            return {
                buyer_id: user.id,
                farmer_id: product.farmer_id,
                product_id: item.product_id,
                quantity: qty,
                status: 'Pending',
                billing_details: {
                    fullName: billingDetails.fullName.trim(),
                    location: billingDetails.location || '',
                    townCity: billingDetails.townCity || '',
                    phoneNumber: normalizedPhone,
                    email: billingDetails.email.trim(),
                    order_amount: orderAmount,
                },
            };
        });

        // Decrement stock first with optimistic guard (.gte('stock', totalQty))
        const decremented = [];
        try {
            for (const [productId, totalQty] of qtyByProduct.entries()) {
                const product = productMap.get(productId);
                const { data: updatedProd, error: stockError } = await supabase
                    .from('products')
                    .update({ stock: product.stock - totalQty })
                    .eq('id', productId)
                    .gte('stock', totalQty)
                    .select('id');

                if (stockError || !updatedProd || updatedProd.length === 0) {
                    throw new Error(`Insufficient stock for ${product.name}`);
                }
                decremented.push({ productId, totalQty });
            }

            const { data: createdOrders, error: orderError } = await supabase
                .from('orders')
                .insert(enrichedItems)
                .select('id, billing_details');

            if (orderError) throw orderError;

            const orderIds = createdOrders.map((o) => o.id);
            res.status(201).json({
                orderIds,
                totalAmount,
                message: 'Orders created successfully',
            });
        } catch (innerError) {
            // Rollback any stock decrements if order insertion failed
            for (const { productId, totalQty } of decremented) {
                const { data: current } = await supabase
                    .from('products')
                    .select('stock')
                    .eq('id', productId)
                    .single();
                if (current) {
                    await supabase
                        .from('products')
                        .update({ stock: current.stock + totalQty })
                        .eq('id', productId);
                }
            }
            throw innerError;
        }
    } catch (error) {
        console.error('Create order error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Get orders for buyer, farmer, or Admin
async function getOrders(req, res) {
    try {
        const user = await verifyToken(req);
        const { buyer_id, farmer_id } = req.query;

        let query = supabase
            .from('orders')
            .select('*, products(name, price, category, farmer_id), buyer:users!buyer_id(name), farmer:users!farmer_id(name)')
            .order('created_at', { ascending: false });

        if (user.role === 'Admin') {
            if (buyer_id) query = query.eq('buyer_id', buyer_id);
            if (farmer_id) query = query.eq('farmer_id', farmer_id);
        } else if (buyer_id && user.id === buyer_id) {
            query = query.eq('buyer_id', buyer_id);
        } else if (farmer_id && user.id === farmer_id) {
            query = query.eq('farmer_id', farmer_id);
        } else {
            throw new Error('Unauthorized: Can only fetch your own orders');
        }

        const { data, error } = await query;
        if (error) throw error;

        const normalizedData = (data || []).map((order) => ({
            id: order.id || '',
            buyer_id: order.buyer_id || '',
            farmer_id: order.farmer_id || '',
            product_id: order.product_id || '',
            quantity: order.quantity || 0,
            status: order.status || 'Pending',
            product: {
                name: order.products?.name || '',
                price: order.products?.price || 0,
                category: order.products?.category || '',
                farmer_id: order.products?.farmer_id || '',
            },
            buyer_name: order.buyer?.name || 'Unknown',
            farmer_name: order.farmer?.name || 'Unknown',
            billing_details: order.billing_details || {},
        }));

        res.json(normalizedData);
    } catch (error) {
        console.error('Get orders error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Update an order status with strict state-machine authorization & stock restoration on cancel
async function updateOrder(req, res) {
    try {
        const user = await verifyToken(req);
        const { id } = req.params;
        const { status } = req.body;

        if (!['Pending', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled'].includes(status)) {
            throw new Error('Invalid status value');
        }

        const { data: order, error: fetchError } = await supabase
            .from('orders')
            .select('buyer_id, farmer_id, product_id, quantity, status')
            .eq('id', id)
            .single();
        if (fetchError || !order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        const isAdmin = user.role === 'Admin';
        const isBuyer = user.id === order.buyer_id;
        const isFarmer = user.id === order.farmer_id;

        if (!isAdmin && !isBuyer && !isFarmer) {
            return res.status(403).json({ error: 'Unauthorized: Can only update your own orders' });
        }

        if (!isAdmin) {
            if (order.status === 'Delivered' || order.status === 'Cancelled') {
                throw new Error('Cannot update an order that is already Delivered or Cancelled');
            }

            if (isBuyer) {
                const allowedBuyerTransition =
                    (status === 'Cancelled' && order.status === 'Pending') ||
                    (status === 'Delivered' && order.status === 'Shipped');
                if (!allowedBuyerTransition) {
                    throw new Error('Unauthorized: Buyers can only cancel Pending orders or mark Shipped orders as Delivered');
                }
            } else if (isFarmer) {
                if (!(status === 'Shipped' && order.status === 'Confirmed')) {
                    throw new Error('Unauthorized: Farmers can only mark Confirmed orders as Shipped');
                }
            }
        }

        const { data, error } = await supabase
            .from('orders')
            .update({ status })
            .eq('id', id)
            .select()
            .single();
        if (error) throw error;

        // Restore product stock if transitioning into Cancelled from a non-cancelled state
        if (status === 'Cancelled' && order.status !== 'Cancelled' && order.product_id && order.quantity > 0) {
            const { data: product } = await supabase
                .from('products')
                .select('stock')
                .eq('id', order.product_id)
                .single();
            if (product) {
                await supabase
                    .from('products')
                    .update({ stock: product.stock + order.quantity })
                    .eq('id', order.product_id);
            }
        }

        res.status(200).json(data);
    } catch (error) {
        console.error('Update order error:', error);
        res.status(400).json({ error: error.message });
    }
}

export { createOrder, getOrders, updateOrder };
