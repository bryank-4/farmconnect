// frontend/src/pages/ProductList.tsx
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import ProductCard from '../components/ProductCard';
import SearchBar from '../components/SearchBar';
import FilterPanel from '../components/FilterPanel';

const ProductList: React.FC = () => {
    const [searchParams] = useSearchParams();
    const [products, setProducts] = useState<any[]>([]);
    const [filteredProducts, setFilteredProducts] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState(() => searchParams.get('search') || '');
    const [filters, setFilters] = useState(() => ({
        category: searchParams.get('category') || '',
        minPrice: 0,
        maxPrice: Infinity,
    }));

    useEffect(() => {
        const urlSearch = searchParams.get('search') || '';
        const urlCategory = searchParams.get('category') || '';
        if (urlSearch) setSearchQuery(urlSearch);
        if (urlCategory) setFilters((prev) => ({ ...prev, category: urlCategory }));
    }, [searchParams]);

    useEffect(() => {
        const fetchProducts = async () => {
            const { data, error } = await supabase
                .from('products')
                .select('*')
                .eq('status', 'active')
                .order('created_at', { ascending: false });
            if (error) console.error(error);
            else {
                setProducts(data || []);
                setFilteredProducts(data || []);
            }
            setLoading(false);
        };
        fetchProducts();
    }, []);

    useEffect(() => {
        let filtered = products;
        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            filtered = filtered.filter((p) =>
                (p.name || '').toLowerCase().includes(q) ||
                (p.description || '').toLowerCase().includes(q)
            );
        }
        if (filters.category) {
            filtered = filtered.filter((p) => p.category === filters.category);
        }
        filtered = filtered.filter(
            (p) => Number(p.price) >= filters.minPrice && Number(p.price) <= filters.maxPrice
        );
        setFilteredProducts(filtered);
    }, [searchQuery, filters, products]);

    if (loading) return <div className="p-6 text-center text-gray-600">Loading...</div>;

    return (
        <div className="mt-6">
            <div className="flex flex-col md:flex-row gap-4">
                <div className="md:w-1/4">
                    <FilterPanel setFilters={setFilters} />
                </div>
                <div className="md:w-3/4">
                    <SearchBar setSearchQuery={setSearchQuery} />
                    {filteredProducts.length === 0 ? (
                        <p className="mt-6 text-gray-500">No products match your search criteria.</p>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
                            {filteredProducts.map((product) => (
                                <ProductCard key={product.id} product={product} />
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default ProductList;
