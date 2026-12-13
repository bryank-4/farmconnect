import 'dotenv/config';
import axios from 'axios';
import supabase from '../config/supabaseSetup.js';

function getEatTimestamp() {
    // East Africa Time (UTC+3) formatted as YYYYMMDDHHmmss
    const eat = new Date(Date.now() + 3 * 60 * 60 * 1000);
    return eat.toISOString().replace(/[^0-9]/g, '').slice(0, 14);
}

function normalizePhoneForMpesa(phoneNumber) {
    const digits = String(phoneNumber || '').replace(/\D/g, '');
    if (digits.startsWith('0') && digits.length === 10) return `254${digits.slice(1)}`;
    if (digits.startsWith('254') && digits.length === 12) return digits;
    throw new Error('Invalid M-Pesa phone number. Expected 2547XXXXXXXX or 07XXXXXXXX.');
}

async function initiateMpesaPayment({ phoneNumber, amount, orderIds, userId }) {
    const consumerKey = process.env.MPESA_CONSUMER_KEY;
    const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
    const shortCode = process.env.MPESA_SHORT_CODE || '174379';
    const passkey = process.env.MPESA_PASSKEY || 'bfb279f9aa9bdbcf158e97dd71a467cd2e0c893059b10f78e6b72ada1ed2c919';
    const callbackUrl =
        process.env.MPESA_CALLBACK_URL ||
        `${process.env.SUPABASE_URL}/functions/v1/mpesa-callback`;

    if (!consumerKey || !consumerSecret) {
        throw new Error('M-Pesa credentials are not configured on the server');
    }

    const formattedPhone = normalizePhoneForMpesa(phoneNumber);
    const normalizedOrderIds = Array.isArray(orderIds) ? orderIds : orderIds ? [orderIds] : [];
    if (normalizedOrderIds.length === 0) {
        throw new Error('At least one order ID is required');
    }

    // Verify all orders exist, belong to the authenticated buyer, and compute server-side amount
    const { data: orders, error: ordersError } = await supabase
        .from('orders')
        .select('id, buyer_id, quantity, status, billing_details, products(price)')
        .in('id', normalizedOrderIds);

    if (ordersError || !orders || orders.length !== normalizedOrderIds.length) {
        throw new Error('One or more orders could not be found');
    }

    if (userId && orders.some((o) => o.buyer_id !== userId)) {
        throw new Error('Unauthorized: Orders do not belong to the authenticated user');
    }

    const computedTotal = orders.reduce((sum, o) => {
        const lineAmount =
            Number(o.billing_details?.order_amount) ||
            Number(o.quantity) * Number(o.products?.price || 0);
        return sum + lineAmount;
    }, 0);

    const payableAmount = Math.max(1, Math.round(computedTotal > 0 ? computedTotal : Number(amount)));
    if (!Number.isFinite(payableAmount) || payableAmount <= 0) {
        throw new Error('Invalid payment amount');
    }

    // Get Daraja OAuth token
    const { data: { access_token } } = await axios.get(
        'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials',
        {
            auth: {
                username: consumerKey,
                password: consumerSecret,
            },
        }
    );

    const timestamp = getEatTimestamp();
    const password = Buffer.from(`${shortCode}${passkey}${timestamp}`).toString('base64');
    // Daraja limits AccountReference to 12 alphanumeric characters
    const accountReference = `FC-${normalizedOrderIds[0].replace(/-/g, '').slice(0, 9).toUpperCase()}`;

    const { data } = await axios.post(
        'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest',
        {
            BusinessShortCode: shortCode,
            Password: password,
            Timestamp: timestamp,
            TransactionType: 'CustomerPayBillOnline',
            Amount: payableAmount,
            PartyA: formattedPhone,
            PartyB: shortCode,
            PhoneNumber: formattedPhone,
            CallBackURL: callbackUrl,
            AccountReference: accountReference,
            TransactionDesc: 'FarmConnect Order Payment',
        },
        {
            headers: {
                Authorization: `Bearer ${access_token}`,
            },
        }
    );

    // Persist CheckoutRequestID on orders and record pending transaction(s)
    if (data?.CheckoutRequestID) {
        await supabase
            .from('orders')
            .update({ checkout_request_id: data.CheckoutRequestID })
            .in('id', normalizedOrderIds);

        const txRows = orders.map((o) => ({
            order_id: o.id,
            checkout_request_id: data.CheckoutRequestID,
            phone_number: formattedPhone,
            amount:
                Number(o.billing_details?.order_amount) ||
                Number(o.quantity) * Number(o.products?.price || 0) ||
                payableAmount,
            status: 'pending',
            payment_method: 'M-Pesa',
        }));

        const { error: txError } = await supabase.from('transactions').insert(txRows);
        if (txError) {
            console.error('Failed to insert pending transactions:', txError);
        }
    }

    return data;
}

export { initiateMpesaPayment };
