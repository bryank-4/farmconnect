// frontend/src/pages/Orders.tsx
import React, { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import OrderTracker from '../components/OrderTracker';

const Orders: React.FC = () => {
    const { user, loading: authLoading } = useAuth();
    const navigate = useNavigate();
    const [orders, setOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (authLoading) return;
        const fetchOrders = async () => {
            if (!user) {
                setLoading(false);
                return;
            }
            const { data, error } = await supabase
                .from('orders')
                .select('*, products(name)')
                .or(`buyer_id.eq.${user.id},farmer_id.eq.${user.id}`)
                .order('created_at', { ascending: false });
            if (error) console.error(error);
            else {
                const filteredOrders = (data || []).filter((order) => order.status !== 'Cancelled');
                setOrders(filteredOrders);
            }
            setLoading(false);
        };
        fetchOrders();
    }, [user, authLoading]);

    if (authLoading || loading) return <div className="p-6 text-center text-gray-600">Loading...</div>;
    if (!user) return <div className="p-6 text-center text-gray-600">Please log in to view orders.</div>;

    return (
        <div className="mt-6">
            <h2 className="text-2xl font-bold text-primary mb-4">Your Orders</h2>
            {orders.length === 0 ? (
                <p>No orders found.</p>
            ) : (
                <div className="space-y-4">
                    {orders.map((order) => {
                        const prod = Array.isArray(order.products) ? order.products[0] : order.products;
                        return (
                            <div
                                key={order.id}
                                className="border rounded p-4 shadow cursor-pointer hover:bg-gray-50"
                                onClick={() => navigate(`/order-details/${order.id}`)}
                            >
                                <p>Product: {prod?.name || 'Deleted Product'}</p>
                                <p>Quantity: {order.quantity}</p>
                                <OrderTracker status={order.status} />
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default Orders;
