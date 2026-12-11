const categoryService = require('../services/category.service');

class CategoryController {
    async list(req, res) {
        try {
            const includeInactive = req.query.includeInactive === 'true';
            const categories = await categoryService.listCategories(req.user.organization_id, includeInactive);
            res.json(categories);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load categories' });
        }
    }

    async getById(req, res) {
        try {
            const cat = await categoryService.getCategory(req.params.id, req.user.organization_id);
            if (!cat) return res.status(404).json({ error: 'Category not found' });
            res.json(cat);
        } catch (err) {
            res.status(500).json({ error: 'Failed to load category' });
        }
    }

    async create(req, res) {
        try {
            const created = await categoryService.createCategory(req.user, req.body || {});
            res.status(201).json(created);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create category' });
        }
    }

    async update(req, res) {
        try {
            const updated = await categoryService.updateCategory(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update category' });
        }
    }

    async remove(req, res) {
        try {
            await categoryService.deleteCategory(req.user, req.params.id);
            res.json({ message: 'Category deleted successfully' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to delete category' });
        }
    }

    async addAttribute(req, res) {
        try {
            const attr = await categoryService.addAttribute(req.user, req.params.id, req.body || {});
            res.status(201).json(attr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to add attribute' });
        }
    }

    async updateAttribute(req, res) {
        try {
            const attr = await categoryService.updateAttribute(req.user, req.params.id, req.params.attrId, req.body || {});
            res.json(attr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update attribute' });
        }
    }
}

module.exports = new CategoryController();
