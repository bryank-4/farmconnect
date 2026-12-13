// backend/services/backend.js
import supabase from '../config/supabaseSetup.js';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';

// Configure multer for memory storage (4 MB cap to stay under Vercel's 4.5 MB body limit)
const storage = multer.memoryStorage();
const upload = multer({
    storage,
    limits: { fileSize: 4 * 1024 * 1024 },
});

const uploadMiddleware = upload.single('image');

// Verify JWT token and get user + DB role
const verifyToken = async (req) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new Error('Unauthorized: No token provided');
    }
    const token = authHeader.split(' ')[1];
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) throw new Error('Unauthorized: Invalid token');

    const { data: userData, error: roleError } = await supabase
        .from('users')
        .select('role')
        .eq('id', user.id)
        .single();
    if (roleError || !userData) throw new Error('Unauthorized: User profile not found');

    return { ...user, role: userData.role };
};

async function handleImageUpload(file, farmer_id) {
    if (!file) return null;
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `${farmer_id}/${uuidv4()}_${safeName}`;
    const { error } = await supabase.storage
        .from('product-images')
        .upload(fileName, file.buffer, {
            contentType: file.mimetype,
        });
    if (error) throw error;
    const { data } = supabase.storage.from('product-images').getPublicUrl(fileName);
    return data.publicUrl;
}

// Create Product (Farmers & Admins only)
async function createProduct(req, res) {
    uploadMiddleware(req, res, async (err) => {
        if (err) return res.status(400).json({ error: err.message });

        try {
            const user = await verifyToken(req);
            if (user.role !== 'Farmer' && user.role !== 'Admin') {
                return res.status(403).json({ error: 'Unauthorized: Only farmers can create products' });
            }

            const { name, description, price, stock, status, farmer_id, category } = req.body;
            const ownerId = user.role === 'Admin' && farmer_id ? farmer_id : user.id;

            if (user.role !== 'Admin' && farmer_id && user.id !== farmer_id) {
                return res.status(403).json({ error: 'Unauthorized: Farmer ID mismatch' });
            }

            const numericPrice = Number(price);
            const numericStock = stock !== undefined && stock !== '' ? Number(stock) : 0;
            if (!name || !category || !Number.isFinite(numericPrice) || numericPrice <= 0) {
                return res.status(400).json({ error: 'Invalid input: name, category, and positive price are required' });
            }
            if (!Number.isFinite(numericStock) || numericStock < 0) {
                return res.status(400).json({ error: 'Stock must be a non-negative number' });
            }

            const imageFile = req.file;
            let images = [];
            if (imageFile) {
                const imageUrl = await handleImageUpload(imageFile, ownerId);
                if (imageUrl) images = [imageUrl];
            }

            const { data, error } = await supabase
                .from('products')
                .insert({
                    name: name.trim(),
                    description: description || '',
                    price: numericPrice,
                    stock: Math.floor(numericStock),
                    status: status === 'inactive' ? 'inactive' : 'active',
                    category,
                    images,
                    farmer_id: ownerId,
                })
                .select()
                .single();
            if (error) throw error;

            res.status(201).json(data);
        } catch (error) {
            console.error('Create product error:', error);
            res.status(400).json({ error: error.message });
        }
    });
}

// Get all products with search, category, price range, farmer_id, and limit support
async function getProducts(req, res) {
    try {
        const { search, category, minPrice, maxPrice, farmer_id, limit } = req.query;

        let query = supabase
            .from('products')
            .select('*, farmer:users!farmer_id(name)')
            .order('created_at', { ascending: false });

        if (farmer_id) {
            query = query.eq('farmer_id', farmer_id);
        } else {
            // Public catalog only returns active products
            query = query.eq('status', 'active');
        }

        if (search) {
            query = query.ilike('name', `%${search}%`);
        }

        if (category && category !== 'All Categories - Default') {
            query = query.eq('category', category);
        }

        const parsedMin = minPrice !== undefined && minPrice !== '' ? Number(minPrice) : NaN;
        const parsedMax = maxPrice !== undefined && maxPrice !== '' ? Number(maxPrice) : NaN;
        if (Number.isFinite(parsedMin)) {
            query = query.gte('price', parsedMin);
        }
        if (Number.isFinite(parsedMax)) {
            query = query.lte('price', parsedMax);
        }

        const parsedLimit = limit !== undefined && limit !== '' ? Number(limit) : NaN;
        if (Number.isInteger(parsedLimit) && parsedLimit > 0) {
            query = query.limit(parsedLimit);
        }

        const { data, error } = await query;
        if (error) throw error;

        const normalizedData = (data || []).map((product) => {
            const farmerObj = Array.isArray(product.farmer) ? product.farmer[0] : product.farmer;
            return {
                id: product.id || '',
                farmer_id: product.farmer_id || '',
                name: product.name || '',
                description: product.description || '',
                price: product.price || 0,
                category: product.category || '',
                images: product.images || [],
                farmer_name: farmerObj?.name || 'Unknown',
                created_at: product.created_at || '',
                stock: product.stock || 0,
                status: product.status || 'active',
            };
        });

        res.json(normalizedData);
    } catch (error) {
        console.error('Get products error:', error);
        res.status(400).json({ error: error.message });
    }
}

// Update Product (verifies true DB ownership, not req.body.farmer_id)
async function updateProduct(req, res) {
    uploadMiddleware(req, res, async (err) => {
        if (err) return res.status(400).json({ error: err.message });

        try {
            const user = await verifyToken(req);
            const { id } = req.params;
            const { name, description, price, stock, status, category } = req.body;

            const { data: existingProduct, error: fetchError } = await supabase
                .from('products')
                .select('farmer_id, images')
                .eq('id', id)
                .single();

            if (fetchError || !existingProduct) {
                return res.status(404).json({ error: 'Product not found' });
            }

            if (user.role !== 'Admin' && user.id !== existingProduct.farmer_id) {
                return res.status(403).json({ error: 'Unauthorized: Can only update your own products' });
            }

            const numericPrice = Number(price);
            const numericStock = stock !== undefined && stock !== '' ? Number(stock) : 0;
            if (!name || !category || !Number.isFinite(numericPrice) || numericPrice <= 0) {
                return res.status(400).json({ error: 'Invalid input: name, category, and positive price are required' });
            }
            if (!Number.isFinite(numericStock) || numericStock < 0) {
                return res.status(400).json({ error: 'Stock must be a non-negative number' });
            }

            let images = existingProduct.images || [];
            const imageFile = req.file;
            if (imageFile) {
                const imageUrl = await handleImageUpload(imageFile, existingProduct.farmer_id);
                if (imageUrl) images = [imageUrl];
            }

            const { data, error } = await supabase
                .from('products')
                .update({
                    name: name.trim(),
                    description: description || '',
                    price: numericPrice,
                    stock: Math.floor(numericStock),
                    status: status === 'inactive' ? 'inactive' : 'active',
                    category,
                    images,
                })
                .eq('id', id)
                .select()
                .single();
            if (error) throw error;

            res.status(200).json(data);
        } catch (error) {
            console.error('Update product error:', error);
            res.status(400).json({ error: error.message });
        }
    });
}

// Delete Product (owner or Admin)
async function deleteProduct(req, res) {
    try {
        const user = await verifyToken(req);
        const { id } = req.params;

        const { data: product, error: fetchError } = await supabase
            .from('products')
            .select('farmer_id')
            .eq('id', id)
            .single();

        if (fetchError || !product) {
            return res.status(404).json({ error: 'Product not found' });
        }

        if (user.role !== 'Admin' && user.id !== product.farmer_id) {
            return res.status(403).json({ error: 'Unauthorized: Can only delete your own products' });
        }

        const { error } = await supabase.from('products').delete().eq('id', id);
        if (error) throw error;
        res.status(204).send();
    } catch (error) {
        console.error('Delete product error:', error);
        res.status(400).json({ error: error.message });
    }
}

export {
    createProduct,
    getProducts,
    updateProduct,
    deleteProduct,
};
