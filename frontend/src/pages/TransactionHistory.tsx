// frontend/src/pages/TransactionHistory.tsx
import React, { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../context/AuthContext';

interface Transaction {
    id: string;
    order_id: string | null;
    mpesa_receipt_number: string | null;
    amount: number;
    status: string;
    payment_method: string;
    created_at: string;
}

const TransactionHistory: React.FC = () => {
    const { user, loading: authLoading } = useAuth();
    const [transactions, setTransactions] = useState<Transaction[]>([]);
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (authLoading) return;
        const fetchTransactions = async () => {
            if (!user || user.role !== 'Admin') {
                setLoading(false);
                return;
            }
            const { data, error } = await supabase
                .from('transactions')
                .select('id, order_id, mpesa_receipt_number, amount, status, payment_method, created_at')
                .order('created_at', { ascending: false });
            if (error) console.error('Fetch transactions error:', error);
            else setTransactions((data as Transaction[]) || []);
            setLoading(false);
        };
        fetchTransactions();
    }, [user, authLoading]);

    const filteredTransactions = statusFilter === 'all'
        ? transactions
        : transactions.filter((t) => t.status === statusFilter);

    const handleExportCsv = () => {
        const header = ['ID', 'Order ID', 'M-Pesa Receipt', 'Amount (KES)', 'Status', 'Payment Method', 'Date'];
        const rows = filteredTransactions.map((t) => [
            t.id,
            t.order_id || '',
            t.mpesa_receipt_number || '',
            String(t.amount),
            t.status,
            t.payment_method,
            new Date(t.created_at).toISOString(),
        ]);
        const csv = [header, ...rows].map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `farmconnect-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    if (authLoading || loading) return <div className="p-6 text-center text-gray-600">Loading...</div>;
    if (!user || user.role !== 'Admin') return <div className="p-6 text-center text-gray-600">Access denied.</div>;

    return (
        <div className="p-6">
            <h2 className="text-2xl font-bold text-gray-800 mb-4">Transaction History</h2>
            <div className="mb-4 flex space-x-4">
                <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="p-2 border rounded"
                >
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="completed">Completed</option>
                    <option value="failed">Failed</option>
                    <option value="cancelled">Cancelled</option>
                </select>
                <button
                    onClick={handleExportCsv}
                    disabled={filteredTransactions.length === 0}
                    className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700 disabled:opacity-50"
                >
                    Export CSV
                </button>
            </div>
            <div className="bg-white p-4 rounded-lg shadow overflow-x-auto">
                {filteredTransactions.length === 0 ? (
                    <p className="text-gray-500 py-4">No transactions recorded yet.</p>
                ) : (
                    <table className="w-full text-left">
                        <thead>
                        <tr className="bg-gray-100">
                            <th className="p-2">#</th>
                            <th className="p-2">Order ID</th>
                            <th className="p-2">M-Pesa Receipt</th>
                            <th className="p-2">Amount</th>
                            <th className="p-2">Status</th>
                            <th className="p-2">Payment Method</th>
                            <th className="p-2">Date</th>
                        </tr>
                        </thead>
                        <tbody>
                        {filteredTransactions.map((t, index) => (
                            <tr key={t.id} className="border-t">
                                <td className="p-2">{index + 1}</td>
                                <td className="p-2">{t.order_id ? `ORD-${t.order_id.slice(0, 8)}` : 'N/A'}</td>
                                <td className="p-2">{t.mpesa_receipt_number || '—'}</td>
                                <td className="p-2">KES {Number(t.amount).toLocaleString()}</td>
                                <td className="p-2">
                                    <span className={
                                        t.status === 'completed'
                                            ? 'text-green-600 font-medium'
                                            : t.status === 'pending'
                                                ? 'text-yellow-600 font-medium'
                                                : 'text-red-600 font-medium'
                                    }>
                                        {t.status}
                                    </span>
                                </td>
                                <td className="p-2">{t.payment_method}</td>
                                <td className="p-2">{new Date(t.created_at).toLocaleDateString()}</td>
                            </tr>
                        ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
};

export default TransactionHistory;
