// frontend/src/components/ProductCard.tsx
import React from 'react';
import { Link } from 'react-router-dom';

interface Product {
    id: string;
    name: string;
    description: string;
    price: number;
    images?: string[] | null;
}

const ProductCard: React.FC<{ product: Product }> = ({ product }) => {
    const imageUrl = product.images?.[0];

    return (
        <div className="border rounded-lg p-4 shadow hover:shadow-lg transition">
            {imageUrl ? (
                <img src={imageUrl} alt={product.name} className="w-full h-48 object-cover rounded" />
            ) : (
                <div className="w-full h-48 bg-gray-200 rounded flex items-center justify-center text-gray-500 text-sm">
                    No Image Available
                </div>
            )}
            <h3 className="text-xl font-semibold mt-2">{product.name}</h3>
            <p className="text-gray-600">{product.description}</p>
            <p className="text-primary font-bold mt-2">KSH {product.price}</p>
            <Link to={`/product/${product.id}`} className="mt-2 inline-block bg-accent text-white px-4 py-2 rounded hover:bg-secondary">
                View Details
            </Link>
        </div>
    );
};

export default ProductCard;
