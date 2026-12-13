import React, { useEffect, useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../utils/supabase';
import { API_URL } from '../utils/api';
import { toast } from 'react-toastify';
import { Line } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, LineElement, PointElement, Title, Tooltip, Legend, Filler } from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Title, Tooltip, Legend, Filler);

interface User {
    id: string;
    email: string | null;
    role: string | null;
    name: string | null;
    location: string | null;
    created_at: string | null;
}

interface Order {
    id: string;
    buyer: { name: string | null } | null;
    farmer: { name: string | null } | null;
    products: { name: string | null; price: number } | { name: string | null; price: number }[] | null;
    product_id: string | null;
    quantity: number;
    status: string | null;
    created_at: string | null;
    billing_details: { order_amount?: number } | null;
}

interface Product {
    id: string;
    farmer_id: string | null;
    name: string | null;
    description: string | null;
    price: number;
    category: string | null;
    status: string | null;
    stock: number;
    created_at: string | null;
    farmer: { name: string | null } | null;
}

interface Stats {
    totalFarmers: number;
    totalBuyers: number;
    totalOrders: number;
    totalRevenue: number;
    activeOrders: number;
}

interface ChartData {
    labels: string[];
    datasets: {
        label: string;
        data: number[];
        borderColor: string;
        backgroundColor: string;
        fill: boolean;
    }[];
}

const getOrderProduct = (products: Order['products']) => {
    if (!products) return null;
    return Array.isArray(products) ? products[0] ?? null : products;
};

const AdminDashboard: React.FC = () => {
    const { user, loading: authLoading } = useAuth();
    const [stats, setStats] = useState<Stats>({ totalFarmers: 0, totalBuyers: 0, totalOrders: 0, totalRevenue: 0, activeOrders: 0 });
    const [users, setUsers] = useState<User[]>([]);
    const [filteredUsers, setFilteredUsers] = useState<User[]>([]);
    const [orders, setOrders] = useState<Order[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [salesData, setSalesData] = useState<ChartData>({
        labels: [],
        datasets: [
            {
                label: 'Sales (KES)',
                data: [],
                borderColor: '#2E7D32',
                backgroundColor: 'rgba(46, 125, 50, 0.2)',
                fill: true,
            },
        ],
    });

    const fetchSalesData = useCallback(async () => {
        try {
            const { data, error } = await supabase
                .from('orders')
                .select('created_at, quantity, products:products!product_id(price), product_id, billing_details')
                .in('status', ['Confirmed', 'Shipped', 'Delivered'])
                .not('created_at', 'is', null);
            if (error) throw error;

            const monthlySales: { [key: string]: { sortKey: number; total: number } } = {};
            (data || []).forEach((order: any) => {
                const date = new Date(order.created_at);
                const monthYear = date.toLocaleString('default', { month: 'short', year: 'numeric' });
                const prod = getOrderProduct(order.products);
                const price = Number(prod?.price) || 0;
                const amount = Number(order.billing_details?.order_amount) || (order.quantity * price);
                if (!monthlySales[monthYear]) {
                    monthlySales[monthYear] = {
                        sortKey: new Date(date.getFullYear(), date.getMonth(), 1).getTime(),
                        total: 0,
                    };
                }
                monthlySales[monthYear].total += amount;
            });

            const sortedEntries = Object.entries(monthlySales).sort((a, b) => a[1].sortKey - b[1].sortKey);
            setSalesData({
                labels: sortedEntries.map(([label]) => label),
                datasets: [
                    {
                        label: 'Sales (KES)',
                        data: sortedEntries.map(([, v]) => v.total),
                        borderColor: '#2E7D32',
                        backgroundColor: 'rgba(46, 125, 50, 0.2)',
                        fill: true,
                    },
                ],
            });
        } catch (error) {
            console.error('Sales data fetch error:', error);
        }
    }, []);

    useEffect(() => {
        if (authLoading) return;
        if (!user || user.role !== 'Admin') {
            setLoading(false);
            return;
        }

        const fetchData = async () => {
            setLoading(true);
            try {
                const { count: farmersCount, error: farmersError } = await supabase
                    .from('users')
                    .select('*', { count: 'exact', head: true })
                    .eq('role', 'Farmer');
                if (farmersError) throw farmersError;

                const { count: buyersCount, error: buyersError } = await supabase
                    .from('users')
                    .select('*', { count: 'exact', head: true })
                    .eq('role', 'Buyer');
                if (buyersError) throw buyersError;

                const { count: ordersCount, error: ordersError } = await supabase
                    .from('orders')
                    .select('*', { count: 'exact', head: true });
                if (ordersError) throw ordersError;

                const { data: completedOrdersData, error: completedOrdersError } = await supabase
                    .from('orders')
                    .select('quantity, products:products!product_id(price), product_id, billing_details, status')
                    .in('status', ['Confirmed', 'Shipped', 'Delivered']);
                if (completedOrdersError) throw completedOrdersError;

                const { count: activeOrdersCount, error: activeOrdersError } = await supabase
                    .from('orders')
                    .select('*', { count: 'exact', head: true })
                    .in('status', ['Pending', 'Confirmed', 'Shipped']);
                if (activeOrdersError) throw activeOrdersError;

                const totalRevenue = (completedOrdersData || []).reduce((sum: number, order: any) => {
                    const prod = getOrderProduct(order.products);
                    const price = Number(prod?.price) || 0;
                    const orderAmount = Number(order.billing_details?.order_amount) || (order.quantity * price);
                    return sum + orderAmount;
                }, 0);

                setStats({
                    totalFarmers: farmersCount || 0,
                    totalBuyers: buyersCount || 0,
                    totalOrders: ordersCount || 0,
                    totalRevenue,
                    activeOrders: activeOrdersCount || 0,
                });

                const { data: allUsers, error: usersError } = await supabase
                    .from('users')
                    .select('*');
                if (usersError) throw usersError;
                setUsers(allUsers || []);
                setFilteredUsers(allUsers || []);

                const { data: recentOrders, error: recentOrdersError } = await supabase
                    .from('orders')
                    .select('*, buyer:users!buyer_id(name), farmer:users!farmer_id(name), products:products!product_id(name, price)')
                    .order('created_at', { ascending: false })
                    .limit(10);
                if (recentOrdersError) throw recentOrdersError;
                setOrders((recentOrders as Order[]) || []);

                const { data: productsData, error: productsError } = await supabase
                    .from('products')
                    .select('*, farmer:users!farmer_id(name)')
                    .order('created_at', { ascending: false })
                    .limit(10);
                if (productsError) throw productsError;
                setProducts((productsData as Product[]) || []);

                await fetchSalesData();
            } catch (error) {
                console.error('Admin fetch error:', error);
                toast.error('Failed to load dashboard data: ' + (error as Error).message);
            } finally {
                setLoading(false);
            }
        };

        fetchData();

        const ordersSubscription = supabase
            .channel('admin_orders')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => fetchData())
            .subscribe();
        const productsSubscription = supabase
            .channel('admin_products')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => fetchData())
            .subscribe();

        return () => {
            supabase.removeChannel(ordersSubscription);
            supabase.removeChannel(productsSubscription);
        };
    }, [user, authLoading, fetchSalesData]);

    useEffect(() => {
        const q = searchTerm.toLowerCase();
        const filtered = users.filter((u) =>
            (u.name?.toLowerCase().includes(q) || false) ||
            (u.email?.toLowerCase().includes(q) || false) ||
            (u.role?.toLowerCase().includes(q) || false) ||
            (u.location?.toLowerCase().includes(q) || false)
        );
        setFilteredUsers(filtered);
    }, [searchTerm, users]);

    const handleBanUser = async (userId: string) => {
        if (!window.confirm('Are you sure you want to permanently ban this user?')) return;
        try {
            const token = await supabase.auth.getSession().then(({ data }) => data.session?.access_token);
            if (!token) throw new Error('No authentication token found');

            const response = await fetch(`${API_URL}/api/admin/ban-user`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({ userId }),
            });

            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Failed to ban user');

            setUsers((prev) => prev.filter((u) => u.id !== userId));
            setFilteredUsers((prev) => prev.filter((u) => u.id !== userId));
            toast.success('User banned successfully');
        } catch (error) {
            console.error('Ban user error:', error);
            toast.error('Failed to ban user: ' + (error as Error).message);
        }
    };

    const handleUpdateOrderStatus = async (orderId: string, status: string) => {
        try {
            const { data, error } = await supabase
                .from('orders')
                .update({ status })
                .eq('id', orderId)
                .select('*');
            if (error) throw error;

            if (data && data.length > 0) {
                setOrders((prev) => prev.map((order) => (order.id === orderId ? { ...order, status: data[0].status } : order)));
                toast.success('Order status updated');
            } else {
                throw new Error('No data returned after update');
            }
        } catch (error) {
            console.error('Update order status error:', error);
            toast.error('Failed to update order status: ' + (error as Error).message);
        }
    };

    const handleProductStatus = async (productId: string, status: string) => {
        try {
            const { error } = await supabase
                .from('products')
                .update({ status })
                .eq('id', productId);
            if (error) throw error;

            setProducts((prev) => prev.map((product) => (product.id === productId ? { ...product, status } : product)));
            toast.success(status === 'active' ? 'Product approved' : 'Product deactivated');
        } catch (error) {
            console.error('Update product status error:', error);
            toast.error(`Failed to update product status: ${(error as Error).message}`);
        }
    };

    if (authLoading || loading) return <div className="text-center text-gray-600 py-8">Loading...</div>;
    if (!user || user.role !== 'Admin') return <div className="text-center text-gray-600 py-8">Access denied: Admins only.</div>;

    return (
        <div className="p-6 bg-gray-100 min-h-screen">
            <h2 className="text-3xl font-bold text-[#2E7D32] mb-6">Admin Dashboard</h2>
            <p className="text-gray-600 mb-6">Welcome back, {user.name || 'Admin'}</p>

            {/* Stats Section */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
                <div className="bg-white p-4 rounded-lg shadow flex items-center transform transition hover:scale-105">
                    <span className="text-[#2E7D32] text-2xl mr-3">👩‍🌾</span>
                    <div>
                        <p className="text-gray-600 text-sm">Total Farmers</p>
                        <p className="text-lg font-semibold text-[#795548]">{stats.totalFarmers}</p>
                    </div>
                </div>
                <div className="bg-white p-4 rounded-lg shadow flex items-center transform transition hover:scale-105">
                    <span className="text-[#FF9800] text-2xl mr-3">🛒</span>
                    <div>
                        <p className="text-gray-600 text-sm">Total Buyers</p>
                        <p className="text-lg font-semibold text-[#795548]">{stats.totalBuyers}</p>
                    </div>
                </div>
                <div className="bg-white p-4 rounded-lg shadow flex items-center transform transition hover:scale-105">
                    <span className="text-[#2E7D32] text-2xl mr-3">📦</span>
                    <div>
                        <p className="text-gray-600 text-sm">Active Orders</p>
                        <p className="text-lg font-semibold text-[#795548]">{stats.activeOrders}</p>
                    </div>
                </div>
                <div className="bg-white p-4 rounded-lg shadow flex items-center transform transition hover:scale-105">
                    <span className="text-[#FF9800] text-2xl mr-3">💰</span>
                    <div>
                        <p className="text-gray-600 text-sm">Total Revenue (Confirmed/Shipped/Delivered)</p>
                        <p className="text-lg font-semibold text-[#795548]">KES {stats.totalRevenue.toLocaleString()}</p>
                    </div>
                </div>
            </div>

            {/* Analytics Section */}
            <div className="bg-white p-6 rounded-lg shadow mb-6">
                <h3 className="text-lg font-semibold text-[#795548] mb-4">Sales Trends (Confirmed, Shipped, Delivered)</h3>
                {salesData.labels.length === 0 ? (
                    <p className="text-gray-500 py-8 text-center">No completed sales data available yet.</p>
                ) : (
                    <div className="h-64">
                        <Line data={salesData} options={{ responsive: true, maintainAspectRatio: false }} />
                    </div>
                )}
            </div>

            {/* User Management Section */}
            <div className="bg-white p-6 rounded-lg shadow mb-6">
                <h3 className="text-lg font-semibold text-[#795548] mb-4">User Management</h3>
                <div className="mb-4">
                    <input
                        type="text"
                        placeholder="Search users..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full p-2 border rounded focus:outline-none focus:ring-2 focus:ring-[#2E7D32]"
                    />
                </div>
                {filteredUsers.length === 0 ? (
                    <p className="text-gray-600">No users found.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left">
                            <thead>
                            <tr className="border-b">
                                <th className="p-2 text-[#2E7D32]">Name</th>
                                <th className="p-2 text-[#2E7D32]">Email</th>
                                <th className="p-2 text-[#2E7D32]">Role</th>
                                <th className="p-2 text-[#2E7D32]">Location</th>
                                <th className="p-2 text-[#2E7D32]">Actions</th>
                            </tr>
                            </thead>
                            <tbody>
                            {filteredUsers.map((u) => (
                                <tr key={u.id} className="border-b hover:bg-gray-50">
                                    <td className="p-2">{u.name || 'N/A'}</td>
                                    <td className="p-2">{u.email || 'N/A'}</td>
                                    <td className="p-2">{u.role || 'N/A'}</td>
                                    <td className="p-2">{u.location || 'N/A'}</td>
                                    <td className="p-2">
                                        {u.id !== user.id && (
                                            <button
                                                onClick={() => handleBanUser(u.id)}
                                                className="bg-red-500 text-white px-3 py-1 rounded hover:bg-red-600 transition"
                                            >
                                                Ban
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Order Oversight Section */}
            <div className="bg-white p-6 rounded-lg shadow mb-6">
                <h3 className="text-lg font-semibold text-[#795548] mb-4">Recent Orders</h3>
                {orders.length === 0 ? (
                    <p className="text-gray-600">No orders found.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left">
                            <thead>
                            <tr className="border-b">
                                <th className="p-2 text-[#2E7D32]">Order ID</th>
                                <th className="p-2 text-[#2E7D32]">Product</th>
                                <th className="p-2 text-[#2E7D32]">Buyer</th>
                                <th className="p-2 text-[#2E7D32]">Farmer</th>
                                <th className="p-2 text-[#2E7D32]">Quantity</th>
                                <th className="p-2 text-[#2E7D32]">Status</th>
                                <th className="p-2 text-[#2E7D32]">Actions</th>
                            </tr>
                            </thead>
                            <tbody>
                            {orders.map((order) => {
                                const prod = getOrderProduct(order.products);
                                return (
                                    <tr key={order.id} className="border-b hover:bg-gray-50">
                                        <td className="p-2">{order.id.slice(0, 8)}</td>
                                        <td className="p-2">{prod?.name || 'N/A'}</td>
                                        <td className="p-2">{order.buyer?.name || 'N/A'}</td>
                                        <td className="p-2">{order.farmer?.name || 'N/A'}</td>
                                        <td className="p-2">{order.quantity || 0}</td>
                                        <td className="p-2">{order.status || 'N/A'}</td>
                                        <td className="p-2">
                                            <select
                                                value={order.status || 'Pending'}
                                                onChange={(e) => handleUpdateOrderStatus(order.id, e.target.value)}
                                                className="border p-1 rounded"
                                            >
                                                <option value="Pending">Pending</option>
                                                <option value="Confirmed">Confirmed</option>
                                                <option value="Shipped">Shipped</option>
                                                <option value="Delivered">Delivered</option>
                                                <option value="Cancelled">Cancelled</option>
                                            </select>
                                        </td>
                                    </tr>
                                );
                            })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Product Moderation Section */}
            <div className="bg-white p-6 rounded-lg shadow">
                <h3 className="text-lg font-semibold text-[#795548] mb-4">Product Moderation</h3>
                {products.length === 0 ? (
                    <p className="text-gray-600">No products found.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left">
                            <thead>
                            <tr className="border-b">
                                <th className="p-2 text-[#2E7D32]">Product Name</th>
                                <th className="p-2 text-[#2E7D32]">Farmer</th>
                                <th className="p-2 text-[#2E7D32]">Price</th>
                                <th className="p-2 text-[#2E7D32]">Stock</th>
                                <th className="p-2 text-[#2E7D32]">Status</th>
                                <th className="p-2 text-[#2E7D32]">Actions</th>
                            </tr>
                            </thead>
                            <tbody>
                            {products.map((product) => (
                                <tr key={product.id} className="border-b hover:bg-gray-50">
                                    <td className="p-2">{product.name || 'N/A'}</td>
                                    <td className="p-2">{product.farmer?.name || 'N/A'}</td>
                                    <td className="p-2">KES {product.price ? product.price.toLocaleString() : '0'}</td>
                                    <td className="p-2">{product.stock || 0}</td>
                                    <td className="p-2">{product.status || 'N/A'}</td>
                                    <td className="p-2 flex space-x-2">
                                        <button
                                            onClick={() => handleProductStatus(product.id, 'active')}
                                            className="bg-[#2E7D32] text-white px-3 py-1 rounded hover:bg-[#256528] transition"
                                        >
                                            Approve
                                        </button>
                                        <button
                                            onClick={() => handleProductStatus(product.id, 'inactive')}
                                            className="bg-red-500 text-white px-3 py-1 rounded hover:bg-red-600 transition"
                                        >
                                            Reject
                                        </button>
                                    </td>
                                </tr>
                            ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
};

export default AdminDashboard;
