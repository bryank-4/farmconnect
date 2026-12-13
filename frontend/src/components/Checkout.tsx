// frontend/src/components/Checkout.tsx
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../utils/supabase';
import { API_URL } from '../utils/api';
import { toast } from 'react-toastify';

interface BillingDetails {
    fullName: string;
    location: string;
    townCity: string;
    phoneNumber: string;
    email: string;
}

interface Product {
    id: string;
    name: string;
}

const Checkout: React.FC = () => {
    const { cart, clearCart } = useCart();
    const { user } = useAuth();
    const navigate = useNavigate();
    const [submitting, setSubmitting] = useState(false);
    const [billingDetails, setBillingDetails] = useState<BillingDetails>({
        fullName: '',
        location: '',
        townCity: '',
        phoneNumber: '',
        email: '',
    });
    const [products, setProducts] = useState<{ [key: string]: Product }>({});
    const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

    // Fetch user details to pre-fill billing form
    useEffect(() => {
        const fetchUserDetails = async () => {
            if (!user) return;

            const { data, error } = await supabase
                .from('users')
                .select('name, email, location, phone_number')
                .eq('id', user.id)
                .single();

            if (error) {
                console.error('Error fetching user details:', error);
                toast.error('Failed to load user details');
                return;
            }

            if (data) {
                setBillingDetails({
                    fullName: data.name || '',
                    location: data.location || '',
                    townCity: '',
                    phoneNumber: data.phone_number || '',
                    email: data.email || '',
                });
            }
        };

        fetchUserDetails();
    }, [user]);

    // Fetch product details for display
    useEffect(() => {
        const fetchProductDetails = async () => {
            const productIds = Array.from(new Set(cart.map(item => item.product_id)));
            if (productIds.length === 0) return;

            const { data, error } = await supabase
                .from('products')
                .select('id, name')
                .in('id', productIds);

            if (error) {
                console.error('Error fetching product details:', error);
                toast.error('Failed to load product details');
                return;
            }

            const productMap = (data || []).reduce((map: { [key: string]: Product }, product: Product) => {
                map[product.id] = product;
                return map;
            }, {});
            setProducts(productMap);
        };

        fetchProductDetails();
    }, [cart]);

    const formatPhoneNumber = (phone: string): string => {
        let cleaned = phone.replace(/\D/g, '');
        if (cleaned.startsWith('0') && cleaned.length === 10) {
            cleaned = '254' + cleaned.slice(1);
        }
        if (cleaned.startsWith('254') && cleaned.length === 12) {
            return cleaned;
        }
        return '';
    };

    const handleCheckout = async () => {
        if (submitting) return;
        if (!user) {
            toast.error('Please log in to complete your purchase');
            navigate('/login');
            return;
        }

        if (!billingDetails.fullName || !billingDetails.phoneNumber || !billingDetails.email) {
            toast.error('Please fill in all required billing details');
            return;
        }

        const formattedPhoneNumber = formatPhoneNumber(billingDetails.phoneNumber);
        if (!formattedPhoneNumber) {
            toast.error('Please enter a valid phone number (e.g., 07XXXXXXXX or 2547XXXXXXXX)');
            return;
        }

        setSubmitting(true);
        try {
            const token = await supabase.auth.getSession().then(({ data }) => data.session?.access_token);
            if (!token) {
                throw new Error('Authentication session expired. Please log in again.');
            }

            // 1. Create orders via backend API so server validates stock, prices, and atomically decrements stock
            const orderResponse = await fetch(`${API_URL}/api/orders`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({
                    items: cart.map((item) => ({
                        product_id: item.product_id,
                        quantity: item.quantity,
                    })),
                    billingDetails: {
                        ...billingDetails,
                        phoneNumber: formattedPhoneNumber,
                    },
                }),
            });

            const orderResult = await orderResponse.json();
            if (!orderResponse.ok) {
                throw new Error(orderResult.error || orderResult.message || 'Failed to create orders');
            }

            const orderIds: string[] = orderResult.orderIds || [];
            if (orderIds.length === 0) {
                throw new Error('No orders were created');
            }

            // 2. Initiate M-Pesa STK push (server computes authoritative amount & links CheckoutRequestID)
            const mpesaResponse = await fetch(`${API_URL}/api/initiate-mpesa-payment`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({
                    phoneNumber: formattedPhoneNumber,
                    amount: orderResult.totalAmount ?? subtotal,
                    orderIds: orderIds.length === 1 ? orderIds[0] : orderIds,
                }),
            });

            const result = await mpesaResponse.json();
            if (!mpesaResponse.ok) {
                throw new Error(result.error || result.message || 'Payment initiation failed');
            }

            if (result.ResponseCode === '0') {
                clearCart();
                toast.success('Payment initiated! Please check your phone to complete the M-Pesa prompt.');
                navigate('/orders');
            } else {
                throw new Error(result.CustomerMessage || result.error || 'Payment initiation failed');
            }
        } catch (error) {
            console.error('Checkout error:', error);
            toast.error(`Checkout failed: ${(error as Error).message}`);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="mt-6 p-4 border rounded shadow">
            <h2 className="text-2xl font-bold text-primary mb-4">Checkout</h2>
            {cart.length === 0 ? (
                <p>
                    Your cart is empty.{' '}
                    <button onClick={() => navigate('/products')} className="text-primary underline">
                        Continue shopping
                    </button>
                </p>
            ) : (
                <>
                    {cart.map((item, index) => {
                        const product = products[item.product_id] || { name: 'Loading...' };
                        return (
                            <div key={index} className="flex justify-between items-center mb-2">
                                <span>{product.name} (x{item.quantity})</span>
                                <span>KSH {(item.price * item.quantity).toLocaleString()}</span>
                            </div>
                        );
                    })}
                    <p className="mt-4 font-bold">Subtotal: KSH {subtotal.toLocaleString()}</p>
                    <div className="mt-4 space-y-2">
                        <input
                            placeholder="Full Name *"
                            value={billingDetails.fullName}
                            onChange={(e) => setBillingDetails({ ...billingDetails, fullName: e.target.value })}
                            className="w-full p-2 border rounded"
                            disabled={submitting}
                        />
                        <input
                            placeholder="Location"
                            value={billingDetails.location}
                            onChange={(e) => setBillingDetails({ ...billingDetails, location: e.target.value })}
                            className="w-full p-2 border rounded"
                            disabled={submitting}
                        />
                        <input
                            placeholder="Town/City"
                            value={billingDetails.townCity}
                            onChange={(e) => setBillingDetails({ ...billingDetails, townCity: e.target.value })}
                            className="w-full p-2 border rounded"
                            disabled={submitting}
                        />
                        <input
                            placeholder="Phone Number *"
                            value={billingDetails.phoneNumber}
                            onChange={(e) => setBillingDetails({ ...billingDetails, phoneNumber: e.target.value })}
                            className="w-full p-2 border rounded"
                            disabled={submitting}
                        />
                        <input
                            placeholder="Email *"
                            value={billingDetails.email}
                            onChange={(e) => setBillingDetails({ ...billingDetails, email: e.target.value })}
                            className="w-full p-2 border rounded"
                            disabled={submitting}
                        />
                    </div>
                    <button
                        onClick={handleCheckout}
                        disabled={submitting}
                        className="mt-4 bg-primary text-white px-4 py-2 rounded hover:bg-secondary disabled:opacity-50"
                    >
                        {submitting ? 'Processing...' : 'Pay with M-Pesa'}
                    </button>
                </>
            )}
        </div>
    );
};

export default Checkout;
