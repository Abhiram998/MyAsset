const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/auth.config');
const userRepository = require('../repositories/user.repository');

async function authenticate(req, res, next) {
    const token = req.cookies && req.cookies.token;

    if (!token) {
        return res.status(401).json({ error: 'Unauthorized: No token provided' });
    }

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        if (!decoded || !decoded.id) {
            return res.status(401).json({ error: 'Unauthorized: Invalid session' });
        }

        const dbUser = await userRepository.findById(decoded.id);
        if (!dbUser) {
            return res.status(401).json({ error: 'Unauthorized: Account not found' });
        }

        const isActive = dbUser.is_active === true || dbUser.is_active === 1;
        if (!isActive) {
            return res.status(401).json({ error: 'Unauthorized: Account deactivated' });
        }

        const currentVersion = Number(dbUser.token_version || 1);
        const tokenVersion = Number(decoded.token_version || 0);
        if (tokenVersion !== currentVersion) {
            return res.status(401).json({ error: 'Unauthorized: Session invalidated' });
        }

        req.user = {
            id: dbUser.id,
            email: dbUser.email,
            organization_id: dbUser.organization_id,
            role_id: dbUser.role_id,
            role_name: dbUser.role_name,
            employee_id: dbUser.employee_id,
            first_name: dbUser.first_name || '',
            last_name: dbUser.last_name || '',
            is_active: true,
            token_version: currentVersion
        };
        next();
    } catch (err) {
        return res.status(401).json({ error: 'Unauthorized: Invalid session' });
    }
}

function requireRole(allowedRoles) {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role_name)) {
            return res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
        }
        next();
    };
}

module.exports = {
    authenticate,
    requireRole
};
